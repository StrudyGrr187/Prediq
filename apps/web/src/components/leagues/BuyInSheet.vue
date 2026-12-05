<script setup lang="ts">
import { computed, watch } from 'vue'
import { formatUsdc, type LeaguePreview, type PoolInfo } from '@prediq/shared'
import { usePaidJoin, useUsdcBalance } from '@/composables/usePool'
import { USDC_FAUCET_URL } from '@/lib/pool'
import Btn from '@/components/Btn.vue'
import LeagueCard from './LeagueCard.vue'

/**
 * Paid-join sheet — the on-chain buy-in flow (own variant; the free join is
 * unchanged). No optimistic join: the sheet stays open through "confirming" and
 * only routes away once the tx is confirmed AND recorded. Amounts via formatUsdc.
 */
const props = defineProps<{
  open: boolean
  preview: LeaguePreview
  /** Live on-chain pool snapshot; falls back to preview counts when absent. */
  pool: PoolInfo | null
}>()
const emit = defineEmits<{ close: []; joined: [leagueId: string] }>()

const leagueId = computed(() => props.preview.id)
const join = usePaidJoin(leagueId)
const balance = useUsdcBalance({ enabled: () => props.open })

const buyIn = computed(() => props.preview.buy_in_lamports)
const buyInLabel = computed(() => formatUsdc(buyIn.value))

const poolTotal = computed(() => props.pool?.totalPool ?? props.preview.member_count * buyIn.value)
const participants = computed(() => props.pool?.memberCount ?? props.preview.member_count)
const poolContext = computed(
  () => `Preistopf aktuell: ${formatUsdc(poolTotal.value)} · ${participants.value} Teilnehmer`,
)

const insufficient = computed(
  () => balance.data.value !== undefined && balance.data.value < buyIn.value,
)

const busy = computed(() => join.phase.value === 'signing' || join.phase.value === 'confirming')
const statusLine = computed(() => {
  if (join.phase.value === 'signing') return 'Warte auf Bestätigung im Wallet …'
  if (join.phase.value === 'confirming') return 'Zahlung wird bestätigt …'
  return null
})

const errorLine = computed(() => {
  if (join.phase.value !== 'error' || !join.errorCode.value) return null
  switch (join.errorCode.value) {
    case 'user_rejected':
      return 'Im Wallet abgebrochen — es wurde nichts gezahlt.'
    case 'insufficient_funds':
      return 'Zu wenig Test-USDC für den Einsatz.'
    case 'no_wallet':
      return 'Bitte zuerst dein Wallet verbinden.'
    case 'wallet_mismatch':
      return 'Phantom ist mit einem anderen Konto verbunden. Bitte abmelden und mit diesem Konto neu anmelden.'
    default:
      return 'Hat nicht geklappt. Versuch es gleich nochmal.'
  }
})
// Show the faucet prominently when the balance is short or the tx failed for it.
const faucetProminent = computed(
  () => insufficient.value || join.errorCode.value === 'insufficient_funds',
)

async function pay() {
  const ok = await join.join()
  if (ok) emit('joined', leagueId.value)
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && !busy.value) emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      join.reset()
      document.addEventListener('keydown', onKeydown)
    } else {
      document.removeEventListener('keydown', onKeydown)
    }
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="!busy && emit('close')"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Einsatz zahlen und beitreten"
          class="flex max-h-[90vh] w-full max-w-md flex-col overflow-y-auto rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) shadow-2xl sm:rounded-2xl"
        >
          <div class="flex items-start justify-between p-6 pb-4">
            <p class="text-sm font-medium text-(--color-accent)">Du bist eingeladen.</p>
            <button
              type="button"
              class="rounded-lg p-1 text-(--color-ink-dim) hover:text-(--color-ink) disabled:opacity-40"
              aria-label="Schließen"
              :disabled="busy"
              @click="emit('close')"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                class="size-5"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          <div class="flex flex-col gap-4 px-6 pb-6">
            <LeagueCard
              :id="preview.id"
              :name="preview.name"
              :description="preview.description"
              :sport="preview.sport"
              :season="preview.season"
              :member-count="preview.member_count"
              :max-members="preview.max_members"
              :scoring-ruleset="preview.scoring_ruleset"
            />

            <!-- Einsatz block -->
            <div class="glass rounded-(--radius-card) p-4">
              <p class="text-sm text-(--color-ink-dim)">Mitmachen kostet</p>
              <p class="tabular mt-1 font-(family-name:--font-mono) text-3xl font-semibold">
                {{ buyInLabel }}
              </p>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                Dein Einsatz landet im Preistopf der Liga.
              </p>
              <p
                class="tabular mt-3 font-(family-name:--font-mono) text-xs text-(--color-ink-faint)"
              >
                {{ poolContext }}
              </p>
            </div>

            <!-- Faucet hint -->
            <a
              :href="USDC_FAUCET_URL"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center justify-between gap-2 rounded-(--radius-control) px-3 py-2 text-sm transition-colors"
              :class="
                faucetProminent
                  ? 'glass !border-(--color-accent)/40 text-(--color-ink)'
                  : 'text-(--color-ink-dim) hover:text-(--color-ink)'
              "
            >
              <span>Kein Test-USDC?</span>
              <span class="font-medium text-(--color-accent)">Test-USDC holen →</span>
            </a>

            <!-- Trust line -->
            <p class="text-xs text-(--color-ink-faint)">
              Auszahlung wird von Prediq bestätigt · Devnet-Testphase, kein echtes Geld.
            </p>

            <!-- Status / error -->
            <p v-if="statusLine" class="text-sm text-(--color-ink-dim)">{{ statusLine }}</p>
            <p v-else-if="errorLine" class="text-sm text-(--color-loss)">{{ errorLine }}</p>

            <Btn variant="primary" block :loading="busy" @click="pay">
              {{ busy ? (statusLine ?? 'Bitte warten …') : 'Einsatz zahlen & beitreten' }}
            </Btn>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--duration-base) var(--ease-spring);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
</style>
