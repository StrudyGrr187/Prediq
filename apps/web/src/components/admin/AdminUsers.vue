<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatUsdc, LEDGER_OPERATION_LABELS, parseAmountInput } from '@prediq/shared'
import { adminApi, AdminError, LEAGUE_STATUS_LABELS } from '@/lib/admin'
import { useAdminAction, useAdminUser, useAdminUsers } from '@/composables/useAdmin'
import { formatAgo, formatDateTime, truncateAddress } from '@/lib/format'
import Btn from '@/components/Btn.vue'
import AdminActionDialog from './AdminActionDialog.vue'

const PROVIDER_LABELS: Record<string, string> = { email: 'E-Mail', google: 'Google' }
/** Wallet-only accounts are stored as internal e-mail users — show them as "Wallet". */
function loginLabel(u: { email: string | null; providers: string[] }): string {
  if (!u.email) return 'Wallet'
  return u.providers.map((p) => PROVIDER_LABELS[p] ?? p).join(', ') || '—'
}
function operationLabel(op: string): string {
  return op in LEDGER_OPERATION_LABELS
    ? LEDGER_OPERATION_LABELS[op as keyof typeof LEDGER_OPERATION_LABELS]
    : op
}

const search = ref('')
const query = ref('')
let debounce: ReturnType<typeof setTimeout> | undefined
watch(search, (value) => {
  clearTimeout(debounce)
  debounce = setTimeout(() => (query.value = value.trim()), 300)
})

const users = useAdminUsers(query)
const selectedId = ref<string | null>(null)
const detail = useAdminUser(selectedId)
const action = useAdminAction()

// ---- dialogs ----
type Dialog = 'adjust' | 'freeze' | null
const dialog = ref<Dialog>(null)
const dialogError = ref<string | null>(null)
const adjustSign = ref<'credit' | 'debit'>('credit')
const adjustInput = ref('')
const adjustUnits = computed(() => parseAmountInput(adjustInput.value))

const frozen = computed(() => !!detail.data.value?.user?.frozen_at)

function open(kind: Dialog) {
  dialogError.value = null
  adjustInput.value = ''
  adjustSign.value = 'credit'
  dialog.value = kind
}

async function confirm(reason: string) {
  const id = selectedId.value
  if (!id) return
  dialogError.value = null
  try {
    if (dialog.value === 'adjust') {
      const units = adjustUnits.value
      if (!units) return
      await action.mutateAsync(() =>
        adminApi.adjustBalance(id, adjustSign.value === 'credit' ? units : -units, reason),
      )
    } else if (dialog.value === 'freeze') {
      await action.mutateAsync(() => adminApi.setFrozen(id, !frozen.value, reason))
    }
    dialog.value = null
  } catch (e) {
    dialogError.value = e instanceof AdminError ? e.message : 'Hat nicht geklappt.'
  }
}
</script>

<template>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
    <!-- List -->
    <section class="min-w-0">
      <input
        v-model="search"
        type="search"
        placeholder="Name, E-Mail, Wallet oder ID"
        aria-label="Nutzer suchen"
        class="glass w-full rounded-(--radius-control) px-3.5 py-2.5 text-sm outline-none focus-visible:border-(--color-accent)/50"
      />
      <div v-if="users.isPending.value" class="mt-4 space-y-2" aria-hidden="true">
        <div v-for="i in 5" :key="i" class="h-14 animate-pulse rounded-lg bg-white/4" />
      </div>
      <p v-else-if="users.error.value" class="mt-4 text-sm text-(--color-loss)">
        {{ users.error.value.message }}
      </p>
      <p
        v-else-if="(users.data.value ?? []).length === 0"
        class="mt-4 text-sm text-(--color-ink-dim)"
      >
        Niemand gefunden.
      </p>
      <ul v-else class="mt-3 divide-y divide-white/5">
        <li v-for="u in users.data.value" :key="u.id">
          <button
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left text-sm transition-colors hover:bg-white/4"
            :class="selectedId === u.id ? 'bg-white/6' : ''"
            @click="selectedId = u.id"
          >
            <div class="min-w-0">
              <p class="flex items-center gap-2 font-medium">
                <span class="truncate">{{
                  u.username ?? u.email ?? truncateAddress(u.wallet_address ?? u.id)
                }}</span>
                <span
                  v-if="u.is_admin"
                  class="rounded-full bg-(--color-accent-soft) px-1.5 py-0.5 text-[10px] text-(--color-accent)"
                >
                  Admin
                </span>
                <span
                  v-if="u.frozen_at"
                  class="rounded-full bg-(--color-loss)/15 px-1.5 py-0.5 text-[10px] text-(--color-loss)"
                >
                  Gesperrt
                </span>
              </p>
              <p class="truncate text-xs text-(--color-ink-faint)">
                {{ loginLabel(u) }} · {{ u.leagues === 1 ? '1 Liga' : `${u.leagues} Ligen` }} · seit
                {{ formatDateTime(u.created_at) }}
              </p>
            </div>
            <span class="tabular shrink-0 font-(family-name:--font-mono) text-sm">
              {{ formatUsdc(u.balance) }}
            </span>
          </button>
        </li>
      </ul>
    </section>

    <!-- Detail -->
    <aside class="glass h-fit rounded-(--radius-card) p-5 lg:sticky lg:top-6">
      <p v-if="!selectedId" class="text-sm text-(--color-ink-dim)">Wähle links einen Nutzer.</p>
      <div v-else-if="detail.isPending.value" class="h-40 animate-pulse rounded-lg bg-white/4" />
      <template v-else-if="detail.data.value?.user">
        <h2 class="font-semibold">
          {{ detail.data.value.user.username ?? detail.data.value.user.email ?? 'Ohne Namen' }}
        </h2>
        <dl class="mt-3 space-y-1.5 text-xs">
          <div class="flex justify-between gap-3">
            <dt class="text-(--color-ink-faint)">ID</dt>
            <dd class="truncate font-(family-name:--font-mono)">{{ detail.data.value.user.id }}</dd>
          </div>
          <div v-if="detail.data.value.user.email" class="flex justify-between gap-3">
            <dt class="text-(--color-ink-faint)">E-Mail</dt>
            <dd class="truncate">{{ detail.data.value.user.email }}</dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-(--color-ink-faint)">Wallet</dt>
            <dd class="truncate font-(family-name:--font-mono)">
              {{ detail.data.value.user.wallet_address ?? '—' }}
            </dd>
          </div>
          <div class="flex justify-between gap-3">
            <dt class="text-(--color-ink-faint)">Zuletzt angemeldet</dt>
            <dd>{{ formatAgo(detail.data.value.user.last_sign_in_at) }}</dd>
          </div>
          <div class="flex justify-between gap-3 pt-1 text-sm">
            <dt class="text-(--color-ink-dim)">Guthaben</dt>
            <dd class="tabular font-(family-name:--font-mono) font-semibold">
              {{ formatUsdc(detail.data.value.balance) }}
            </dd>
          </div>
        </dl>

        <div class="mt-4 flex flex-wrap gap-2">
          <Btn size="sm" variant="secondary" @click="open('adjust')">Guthaben korrigieren</Btn>
          <Btn size="sm" :variant="frozen ? 'secondary' : 'danger'" @click="open('freeze')">
            {{ frozen ? 'Entsperren' : 'Sperren' }}
          </Btn>
        </div>

        <h3 class="mt-6 text-xs font-semibold text-(--color-ink-dim)">Buchungen</h3>
        <ul class="mt-2 max-h-72 divide-y divide-white/5 overflow-y-auto text-xs">
          <li
            v-for="row in detail.data.value.ledger"
            :key="row.id"
            class="flex items-center justify-between gap-3 py-2"
          >
            <div class="min-w-0">
              <p class="font-medium">{{ operationLabel(row.operation) }}</p>
              <p
                class="truncate font-(family-name:--font-mono) text-[10px] text-(--color-ink-faint)"
              >
                {{ row.idempotency_key }}
              </p>
            </div>
            <div class="shrink-0 text-right">
              <p
                class="tabular font-(family-name:--font-mono)"
                :class="row.amount > 0 ? 'text-(--color-win)' : ''"
              >
                {{ row.amount > 0 ? '+' : '' }}{{ formatUsdc(row.amount) }}
              </p>
              <p class="text-[10px] text-(--color-ink-faint)">{{ formatAgo(row.created_at) }}</p>
            </div>
          </li>
          <li v-if="detail.data.value.ledger.length === 0" class="py-2 text-(--color-ink-faint)">
            Keine Buchungen.
          </li>
        </ul>

        <h3 class="mt-5 text-xs font-semibold text-(--color-ink-dim)">Ligen</h3>
        <ul class="mt-2 space-y-1 text-xs">
          <li v-for="l in detail.data.value.leagues" :key="l.id" class="flex justify-between gap-3">
            <RouterLink :to="`/ligen/${l.id}`" class="truncate hover:underline">{{
              l.name
            }}</RouterLink>
            <span class="shrink-0 text-(--color-ink-faint)">
              {{ LEAGUE_STATUS_LABELS[l.status] ?? l.status }} ·
              {{ l.buy_in > 0 ? formatUsdc(l.buy_in) : 'kostenlos' }}
            </span>
          </li>
          <li v-if="detail.data.value.leagues.length === 0" class="text-(--color-ink-faint)">
            Keine Ligen.
          </li>
        </ul>
      </template>
    </aside>

    <AdminActionDialog
      :open="dialog === 'adjust'"
      title="Guthaben korrigieren"
      body="Bucht gegen das Kassenkonto. Abzüge gehen nur bis zum verfügbaren Guthaben."
      reason-label="Begründung (Audit-Log — der Nutzer sieht sie in seinem Verlauf)"
      confirm-label="Buchen"
      :busy="action.isPending.value"
      :error="dialogError"
      :can-confirm="(adjustUnits ?? 0) > 0"
      @confirm="confirm"
      @cancel="dialog = null"
    >
      <div class="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Richtung">
        <button
          v-for="opt in [
            { key: 'credit', label: 'Gutschrift' },
            { key: 'debit', label: 'Abzug' },
          ]"
          :key="opt.key"
          type="button"
          role="radio"
          :aria-checked="adjustSign === opt.key"
          class="glass rounded-(--radius-control) px-3 py-2 text-sm"
          :class="
            adjustSign === opt.key ? '!border-(--color-accent) !bg-(--color-accent-soft)' : ''
          "
          @click="adjustSign = opt.key as 'credit' | 'debit'"
        >
          {{ opt.label }}
        </button>
      </div>
      <label class="text-xs font-medium text-(--color-ink-dim)">
        Betrag
        <input
          v-model="adjustInput"
          type="text"
          inputmode="decimal"
          placeholder="0,00"
          class="glass tabular mt-1 w-full rounded-(--radius-control) px-3 py-2 font-(family-name:--font-mono) text-sm text-(--color-ink) outline-none focus-visible:border-(--color-accent)/50"
        />
      </label>
    </AdminActionDialog>

    <AdminActionDialog
      :open="dialog === 'freeze'"
      :title="frozen ? 'Konto entsperren?' : 'Konto sperren?'"
      :body="
        frozen
          ? 'Auszahlungen, Einsätze und Test-Guthaben sind danach wieder möglich.'
          : 'Auszahlungen, neue Einsätze und Test-Guthaben werden pausiert. Tipps in laufenden Ligen bleiben.'
      "
      :confirm-label="frozen ? 'Entsperren' : 'Sperren'"
      :destructive="!frozen"
      :busy="action.isPending.value"
      :error="dialogError"
      @confirm="confirm"
      @cancel="dialog = null"
    />
  </div>
</template>
