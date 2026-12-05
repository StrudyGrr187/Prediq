<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  formatUsdc,
  formatUsdcAmount,
  LEDGER_OPERATION_LABELS,
  parseAmountInput,
  WITHDRAWAL_STATUS_LABELS,
  withdrawalRequestSchema,
  type WithdrawalStatus,
} from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import {
  useDepositAddress,
  useMyLedger,
  useMyWallet,
  usePublicConfig,
  useWalletActions,
} from '@/composables/useWallet'
import { explorerAddressUrl, explorerTxUrl, WalletError } from '@/lib/wallet'
import { formatDateTime, truncateAddress } from '@/lib/format'
import Btn from '@/components/Btn.vue'
import EmptyState from '@/components/EmptyState.vue'
import WalletButton from '@/components/WalletButton.vue'

/**
 * Kasse: the account balance in one place. Test money from the faucet, deposits
 * to a personal address, withdrawals to any wallet, and the full history.
 */
const auth = useAuthStore()
const config = usePublicConfig()
const wallet = useMyWallet()
const ledger = useMyLedger()
const actions = useWalletActions()

const summary = computed(() => wallet.data.value ?? null)

// Deposits and withdrawals settle in the background (cron): when the polled
// balance moves, refresh the history and drop status lines that are now stale.
watch(
  () => summary.value?.balance,
  (balance, previous) => {
    if (previous === undefined || balance === previous) return
    void ledger.refetch()
    scanMessage.value = null
  },
)
watch(
  () => summary.value?.withdrawals.map((w) => w.status).join(),
  (now, before) => {
    if (before !== undefined && now !== before) withdrawDone.value = null
  },
)
const cluster = computed(
  () => summary.value?.asset?.cluster ?? config.data.value?.network ?? 'devnet',
)

// ---- clock for the faucet countdown ----
const now = ref(Date.now())
const timer = setInterval(() => (now.value = Date.now()), 15_000)
onBeforeUnmount(() => clearInterval(timer))

// ---- faucet ----
const faucetMessage = ref<{ ok: boolean; text: string } | null>(null)
const faucetWaitMinutes = computed(() => {
  const next = summary.value?.faucet.next_claim_at
  if (!next) return 0
  const ms = new Date(next).getTime() - now.value
  return ms <= 0 ? 0 : Math.max(Math.round(ms / 60_000), 1)
})

async function claimFaucet() {
  faucetMessage.value = null
  try {
    const res = await actions.faucet.mutateAsync()
    faucetMessage.value = { ok: true, text: `${formatUsdc(res.amount)} gutgeschrieben.` }
  } catch (e) {
    faucetMessage.value = {
      ok: false,
      text: e instanceof WalletError ? e.message : 'Hat nicht geklappt. Nochmal versuchen?',
    }
  }
}

// ---- deposit ----
const showDeposit = ref(false)
const depositsEnabled = computed(() => config.data.value?.deposits_enabled ?? false)
const deposit = useDepositAddress(() => showDeposit.value && depositsEnabled.value)
const copiedDeposit = ref(false)
const scanMessage = ref<string | null>(null)

const SCAN_COPY: Record<string, string> = {
  credited: 'Gutgeschrieben. Dein Guthaben ist aktuell.',
  swept: 'Eingang erkannt. In etwa einer Minute ist er gutgeschrieben.',
  pending: 'Eingang erkannt. In etwa einer Minute ist er gutgeschrieben.',
  empty: 'Noch nichts angekommen. Überweisungen brauchen manchmal ein paar Sekunden.',
}

async function copyDepositAddress() {
  const address = deposit.data.value?.address
  if (!address) return
  await navigator.clipboard.writeText(address)
  copiedDeposit.value = true
  setTimeout(() => (copiedDeposit.value = false), 1500)
}

async function scanDeposit() {
  scanMessage.value = null
  try {
    const status = await actions.checkDeposit.mutateAsync()
    scanMessage.value =
      SCAN_COPY[status] ?? 'Prüfen hat nicht geklappt. Versuch es gleich noch einmal.'
  } catch (e) {
    scanMessage.value = e instanceof WalletError ? e.message : 'Prüfen hat nicht geklappt.'
  }
}

const DEPOSIT_STATUS: Record<string, string> = {
  sweeping: 'Wird gutgeschrieben',
  credited: 'Gutgeschrieben',
  failed: 'Fehlgeschlagen',
}

// ---- withdrawal ----
const withdrawalsEnabled = computed(() => config.data.value?.withdrawals_enabled ?? false)
const amountInput = ref('')
const destination = ref('')
// Prefill with the linked wallet once the profile is there (never overwrite input).
watch(
  () => auth.user?.wallet_address,
  (address) => {
    if (address && destination.value === '') destination.value = address
  },
  { immediate: true },
)
const withdrawError = ref<string | null>(null)
const withdrawDone = ref<string | null>(null)
// A server error refers to the last attempt — drop it once the user edits.
watch([amountInput, destination], () => {
  withdrawError.value = null
})

const amountUnits = computed(() => parseAmountInput(amountInput.value))
const withdrawValidation = computed(() => {
  const s = summary.value
  if (!s) return null
  if (amountInput.value.trim() === '') return null
  const units = amountUnits.value
  if (units === null || units <= 0) return 'Bitte gib einen gültigen Betrag ein.'
  if (units < s.limits.min_withdrawal) return `Mindestens ${formatUsdc(s.limits.min_withdrawal)}.`
  if (units > s.balance) return 'Das ist mehr als dein Guthaben.'
  if (units > s.limits.daily_remaining) {
    return `Heute sind noch ${formatUsdc(s.limits.daily_remaining)} möglich.`
  }
  return null
})
const canWithdraw = computed(
  () =>
    withdrawalsEnabled.value &&
    !summary.value?.frozen &&
    amountUnits.value !== null &&
    amountUnits.value > 0 &&
    withdrawValidation.value === null &&
    destination.value.trim() !== '',
)

function fillMax() {
  const s = summary.value
  if (!s) return
  amountInput.value = formatUsdcAmount(Math.min(s.balance, s.limits.daily_remaining))
}

async function withdraw() {
  withdrawError.value = null
  withdrawDone.value = null
  const parsed = withdrawalRequestSchema.safeParse({
    amount: amountUnits.value,
    destination: destination.value.trim(),
  })
  if (!parsed.success) {
    withdrawError.value = 'Bitte prüfe Betrag und Adresse.'
    return
  }
  try {
    const status = await actions.withdraw.mutateAsync(parsed.data)
    withdrawDone.value =
      status === 'held'
        ? 'Angefragt. Größere Beträge geben wir kurz von Hand frei.'
        : 'Unterwegs. Das dauert meist unter einer Minute.'
    amountInput.value = ''
  } catch (e) {
    withdrawError.value = e instanceof WalletError ? e.message : 'Hat nicht geklappt.'
  }
}

async function cancelWithdrawal(id: string) {
  withdrawError.value = null
  try {
    await actions.cancelWithdrawal.mutateAsync(id)
  } catch (e) {
    withdrawError.value = e instanceof WalletError ? e.message : 'Hat nicht geklappt.'
  }
}

function withdrawalTone(status: WithdrawalStatus): string {
  if (status === 'settled') return 'text-(--color-win)'
  if (status === 'failed' || status === 'rejected') return 'text-(--color-loss)'
  if (status === 'cancelled') return 'text-(--color-ink-faint)'
  return 'text-(--color-ink-dim)'
}
</script>

<template>
  <div>
    <header>
      <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Kasse</h1>
      <p class="mt-1 text-sm text-(--color-ink-dim)">
        Dein Guthaben für Ligen mit Einsatz. In der Testphase spielst du nur mit Test-Guthaben.
      </p>
    </header>

    <div v-if="!auth.isAuthenticated" class="mt-8">
      <EmptyState
        title="Melde dich an, um deine Kasse zu sehen"
        description="Mit Google, E-Mail oder Wallet. Test-Guthaben gibt es danach gratis."
      >
        <template #action>
          <div class="min-w-52">
            <WalletButton />
          </div>
        </template>
      </EmptyState>
    </div>

    <template v-else>
      <!-- Frozen -->
      <div
        v-if="summary?.frozen"
        class="mt-6 rounded-(--radius-card) border border-(--color-loss)/30 bg-(--color-loss)/10 p-4 text-sm"
        role="alert"
      >
        Dein Konto ist gerade gesperrt. Auszahlungen und neue Einsätze sind pausiert. Bitte melde
        dich beim Support.
      </div>

      <!-- Balance -->
      <section class="glass mt-6 rounded-(--radius-card) p-6 md:p-8" aria-label="Guthaben">
        <p class="text-sm text-(--color-ink-dim)">Verfügbares Guthaben</p>
        <p
          class="tabular mt-1 font-(family-name:--font-mono) text-4xl font-semibold md:text-5xl"
          aria-live="polite"
        >
          <template v-if="summary">{{ formatUsdc(summary.balance) }}</template>
          <span v-else class="inline-block h-10 w-48 animate-pulse rounded-lg bg-white/6" />
        </p>
        <dl v-if="summary" class="mt-5 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <div>
            <dt class="text-(--color-ink-faint)">In laufenden Ligen</dt>
            <dd class="tabular font-(family-name:--font-mono)">
              {{ formatUsdc(summary.in_leagues) }}
            </dd>
          </div>
          <div v-if="summary.pending_withdrawals > 0">
            <dt class="text-(--color-ink-faint)">Auszahlung läuft</dt>
            <dd class="tabular font-(family-name:--font-mono)">
              {{ formatUsdc(summary.pending_withdrawals) }}
            </dd>
          </div>
          <div v-if="summary.asset?.is_test">
            <dt class="text-(--color-ink-faint)">Währung</dt>
            <dd>{{ summary.asset.name }}</dd>
          </div>
        </dl>
      </section>

      <div class="mt-6 grid gap-6 lg:grid-cols-2">
        <!-- Faucet -->
        <section
          v-if="summary?.faucet.enabled"
          class="glass rounded-(--radius-card) p-5 md:p-6 lg:col-span-2"
          aria-labelledby="faucet-title"
        >
          <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="faucet-title" class="font-semibold">Test-Guthaben holen</h2>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                {{ formatUsdc(summary.faucet.amount) }} zum Ausprobieren, so oft du willst — mit
                kurzer Pause dazwischen.
              </p>
            </div>
            <Btn
              :loading="actions.faucet.isPending.value"
              :disabled="faucetWaitMinutes > 0 || summary.frozen"
              @click="claimFaucet"
            >
              {{
                faucetWaitMinutes > 0
                  ? `Wieder in ${faucetWaitMinutes} Min.`
                  : `${formatUsdc(summary.faucet.amount)} holen`
              }}
            </Btn>
          </div>
          <p
            v-if="faucetMessage"
            class="mt-3 text-sm"
            :class="faucetMessage.ok ? 'text-(--color-win)' : 'text-(--color-loss)'"
            role="status"
          >
            {{ faucetMessage.text }}
          </p>
        </section>

        <!-- Deposit -->
        <section class="glass rounded-(--radius-card) p-5 md:p-6" aria-labelledby="deposit-title">
          <h2 id="deposit-title" class="font-semibold">Einzahlen</h2>
          <p class="mt-1 text-sm text-(--color-ink-dim)">
            Schick Test-USDC an deine persönliche Adresse. Wir schreiben es dir automatisch gut.
          </p>

          <p v-if="!depositsEnabled" class="mt-4 text-sm text-(--color-ink-faint)">
            Einzahlungen sind gerade pausiert.
          </p>
          <template v-else>
            <Btn
              v-if="!showDeposit"
              class="mt-4"
              variant="secondary"
              size="sm"
              :disabled="summary?.frozen"
              @click="showDeposit = true"
            >
              Adresse anzeigen
            </Btn>
            <div v-else class="mt-4">
              <p v-if="deposit.isPending.value" class="text-sm text-(--color-ink-dim)">
                Adresse wird vorbereitet …
              </p>
              <p v-else-if="deposit.error.value" class="text-sm text-(--color-loss)">
                {{
                  deposit.error.value instanceof WalletError
                    ? deposit.error.value.message
                    : 'Adresse gerade nicht verfügbar.'
                }}
              </p>
              <template v-else-if="deposit.data.value">
                <button
                  type="button"
                  class="glass flex w-full items-center justify-between gap-3 rounded-(--radius-control) px-3.5 py-3 text-left font-(family-name:--font-mono) text-xs break-all hover:border-(--color-accent)/40 sm:text-sm"
                  :aria-label="'Adresse kopieren'"
                  @click="copyDepositAddress"
                >
                  <span>{{ deposit.data.value.address }}</span>
                  <span class="shrink-0 font-sans text-xs font-medium text-(--color-accent)">
                    {{ copiedDeposit ? 'Kopiert' : 'Kopieren' }}
                  </span>
                </button>
                <p class="mt-2 text-xs text-(--color-ink-faint)">
                  Nur Test-USDC im Testnetz senden. Mindestens
                  {{ formatUsdc(summary?.limits.min_deposit ?? 0) }}.
                  <a
                    :href="explorerAddressUrl(deposit.data.value.address, cluster)"
                    target="_blank"
                    rel="noopener"
                    class="underline hover:text-(--color-ink)"
                  >
                    Im Explorer ansehen
                  </a>
                </p>
                <div class="mt-4 flex flex-wrap items-center gap-3">
                  <Btn
                    size="sm"
                    :loading="actions.checkDeposit.isPending.value"
                    @click="scanDeposit"
                  >
                    Einzahlung prüfen
                  </Btn>
                  <p v-if="scanMessage" class="text-sm text-(--color-ink-dim)" role="status">
                    {{ scanMessage }}
                  </p>
                </div>
              </template>
            </div>
          </template>

          <ul v-if="summary && summary.deposits.length > 0" class="mt-5 divide-y divide-white/5">
            <li
              v-for="d in summary.deposits"
              :key="d.id"
              class="flex items-center justify-between gap-3 py-2.5 text-sm"
            >
              <div>
                <p class="tabular font-(family-name:--font-mono)">+{{ formatUsdc(d.amount) }}</p>
                <p class="text-xs text-(--color-ink-faint)">{{ formatDateTime(d.created_at) }}</p>
              </div>
              <div class="text-right">
                <p class="text-xs text-(--color-ink-dim)">{{ DEPOSIT_STATUS[d.status] }}</p>
                <a
                  v-if="d.signature"
                  :href="explorerTxUrl(d.signature, cluster)"
                  target="_blank"
                  rel="noopener"
                  class="text-xs text-(--color-ink-faint) underline hover:text-(--color-ink)"
                >
                  Beleg
                </a>
              </div>
            </li>
          </ul>
        </section>

        <!-- Withdraw -->
        <section class="glass rounded-(--radius-card) p-5 md:p-6" aria-labelledby="withdraw-title">
          <h2 id="withdraw-title" class="font-semibold">Auszahlen</h2>
          <p class="mt-1 text-sm text-(--color-ink-dim)">
            Auf jede Wallet-Adresse. Kleine Beträge gehen sofort raus, größere geben wir kurz frei.
          </p>

          <p v-if="!withdrawalsEnabled" class="mt-4 text-sm text-(--color-ink-faint)">
            Auszahlungen sind gerade pausiert.
          </p>
          <form v-else class="mt-4 flex flex-col gap-3" @submit.prevent="withdraw">
            <label class="text-xs font-medium text-(--color-ink-dim)">
              Betrag
              <span
                class="glass mt-1 flex items-center gap-2 rounded-(--radius-control) px-3.5 py-2.5 focus-within:border-(--color-accent)/50"
              >
                <input
                  v-model="amountInput"
                  type="text"
                  inputmode="decimal"
                  autocomplete="off"
                  placeholder="0,00"
                  class="tabular w-full bg-transparent font-(family-name:--font-mono) text-base text-(--color-ink) outline-none"
                />
                <button
                  type="button"
                  class="shrink-0 text-xs font-semibold text-(--color-accent) hover:underline"
                  @click="fillMax"
                >
                  Alles
                </button>
              </span>
            </label>
            <label class="text-xs font-medium text-(--color-ink-dim)">
              An Adresse
              <input
                v-model="destination"
                type="text"
                autocomplete="off"
                spellcheck="false"
                placeholder="Wallet-Adresse"
                class="glass mt-1 w-full rounded-(--radius-control) px-3.5 py-2.5 font-(family-name:--font-mono) text-xs text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50 sm:text-sm"
              />
            </label>
            <p v-if="summary" class="text-xs text-(--color-ink-faint)">
              Mindestens {{ formatUsdc(summary.limits.min_withdrawal) }} · heute noch
              {{ formatUsdc(summary.limits.daily_remaining) }} möglich
            </p>
            <p v-if="withdrawValidation" class="text-sm text-(--color-loss)">
              {{ withdrawValidation }}
            </p>
            <p v-if="withdrawError" class="text-sm text-(--color-loss)" role="alert">
              {{ withdrawError }}
            </p>
            <p v-if="withdrawDone" class="text-sm text-(--color-win)" role="status">
              {{ withdrawDone }}
            </p>
            <Btn type="submit" :disabled="!canWithdraw" :loading="actions.withdraw.isPending.value">
              Auszahlen
            </Btn>
          </form>

          <ul v-if="summary && summary.withdrawals.length > 0" class="mt-5 divide-y divide-white/5">
            <li
              v-for="w in summary.withdrawals"
              :key="w.id"
              class="flex items-center justify-between gap-3 py-2.5 text-sm"
            >
              <div class="min-w-0">
                <p class="tabular font-(family-name:--font-mono)">{{ formatUsdc(-w.amount) }}</p>
                <p class="truncate text-xs text-(--color-ink-faint)">
                  an {{ truncateAddress(w.destination) }} · {{ formatDateTime(w.created_at) }}
                </p>
              </div>
              <div class="shrink-0 text-right">
                <p class="text-xs" :class="withdrawalTone(w.status)">
                  {{ WITHDRAWAL_STATUS_LABELS[w.status] }}
                </p>
                <button
                  v-if="w.status === 'held'"
                  type="button"
                  class="text-xs font-medium text-(--color-accent) hover:underline disabled:opacity-50"
                  :disabled="actions.cancelWithdrawal.isPending.value"
                  @click="cancelWithdrawal(w.id)"
                >
                  Stornieren
                </button>
                <a
                  v-else-if="w.signature"
                  :href="explorerTxUrl(w.signature, cluster)"
                  target="_blank"
                  rel="noopener"
                  class="text-xs text-(--color-ink-faint) underline hover:text-(--color-ink)"
                >
                  Beleg
                </a>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <!-- History -->
      <section
        class="glass mt-6 rounded-(--radius-card) p-5 md:p-6"
        aria-labelledby="history-title"
      >
        <h2 id="history-title" class="font-semibold">Verlauf</h2>
        <div v-if="ledger.isPending.value" class="mt-4 space-y-2" aria-hidden="true">
          <div v-for="i in 4" :key="i" class="h-10 animate-pulse rounded-lg bg-white/4" />
        </div>
        <p
          v-else-if="(ledger.data.value ?? []).length === 0"
          class="mt-4 text-sm text-(--color-ink-dim)"
        >
          Noch keine Buchungen. Hol dir oben Test-Guthaben, dann geht's los.
        </p>
        <ul v-else class="mt-3 divide-y divide-white/5">
          <li
            v-for="entry in ledger.data.value"
            :key="entry.id"
            class="flex items-center justify-between gap-3 py-3 text-sm"
          >
            <div class="min-w-0">
              <p class="font-medium">
                {{ LEDGER_OPERATION_LABELS[entry.operation] }}
                <RouterLink
                  v-if="entry.league_id && entry.league_name"
                  :to="`/ligen/${entry.league_id}`"
                  class="font-normal text-(--color-ink-dim) hover:text-(--color-ink)"
                >
                  · {{ entry.league_name }}
                </RouterLink>
              </p>
              <p class="truncate text-xs text-(--color-ink-faint)">
                {{ formatDateTime(entry.created_at) }}
                <template v-if="entry.reason"> · {{ entry.reason }}</template>
              </p>
            </div>
            <div class="shrink-0 text-right">
              <p
                class="tabular font-(family-name:--font-mono) font-medium"
                :class="entry.amount > 0 ? 'text-(--color-win)' : ''"
              >
                {{ entry.amount > 0 ? '+' : '' }}{{ formatUsdc(entry.amount) }}
              </p>
              <p class="tabular font-(family-name:--font-mono) text-xs text-(--color-ink-faint)">
                {{ formatUsdc(entry.balance_after) }}
              </p>
            </div>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>
