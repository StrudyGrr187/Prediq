<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  formatUsdc,
  WITHDRAWAL_STATUS_LABELS,
  type AdminWithdrawal,
  type WithdrawalStatus,
} from '@prediq/shared'
import { adminApi, AdminError } from '@/lib/admin'
import { explorerTxUrl } from '@/lib/wallet'
import { useAdminAction, useAdminDeposits, useAdminWithdrawals } from '@/composables/useAdmin'
import { formatAgo, truncateAddress } from '@/lib/format'
import Btn from '@/components/Btn.vue'
import AdminActionDialog from './AdminActionDialog.vue'

const view = ref<'withdrawals' | 'deposits'>('withdrawals')
const status = ref<WithdrawalStatus | null>('held')
const withdrawals = useAdminWithdrawals(status)
const deposits = useAdminDeposits()
const action = useAdminAction()

const STATUS_FILTERS: { value: WithdrawalStatus | null; label: string }[] = [
  { value: 'held', label: 'Zur Freigabe' },
  { value: null, label: 'Alle' },
  { value: 'submitted', label: 'Unterwegs' },
  { value: 'settled', label: 'Ausgezahlt' },
  { value: 'failed', label: 'Fehlgeschlagen' },
  { value: 'rejected', label: 'Abgelehnt' },
]

const DEPOSIT_LABELS: Record<string, string> = {
  sweeping: 'Wird gutgeschrieben',
  credited: 'Gutgeschrieben',
  failed: 'Fehlgeschlagen',
}

const target = ref<AdminWithdrawal | null>(null)
const mode = ref<'approve' | 'reject' | null>(null)
const dialogError = ref<string | null>(null)
const dialogTitle = computed(() =>
  target.value
    ? `${formatUsdc(target.value.amount)} ${mode.value === 'approve' ? 'freigeben' : 'ablehnen'}?`
    : '',
)

function openDialog(w: AdminWithdrawal, m: 'approve' | 'reject') {
  target.value = w
  mode.value = m
  dialogError.value = null
}

async function confirm(reason: string) {
  const w = target.value
  if (!w) return
  dialogError.value = null
  try {
    if (mode.value === 'approve') await action.mutateAsync(() => adminApi.approveWithdrawal(w.id))
    else await action.mutateAsync(() => adminApi.rejectWithdrawal(w.id, reason))
    mode.value = null
  } catch (e) {
    dialogError.value = e instanceof AdminError ? e.message : 'Hat nicht geklappt.'
  }
}

function tone(s: WithdrawalStatus): string {
  if (s === 'settled') return 'bg-(--color-win)/15 text-(--color-win)'
  if (s === 'failed' || s === 'rejected') return 'bg-(--color-loss)/15 text-(--color-loss)'
  if (s === 'held') return 'bg-(--color-accent-soft) text-(--color-accent)'
  return 'bg-white/6 text-(--color-ink-dim)'
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center gap-2" role="tablist" aria-label="Zahlungen">
      <button
        v-for="opt in [
          { key: 'withdrawals', label: 'Auszahlungen' },
          { key: 'deposits', label: 'Einzahlungen' },
        ]"
        :key="opt.key"
        type="button"
        role="tab"
        :aria-selected="view === opt.key"
        class="rounded-(--radius-control) px-3.5 py-2 text-sm font-medium"
        :class="
          view === opt.key
            ? 'bg-white/8 text-(--color-ink)'
            : 'text-(--color-ink-dim) hover:text-(--color-ink)'
        "
        @click="view = opt.key as 'withdrawals' | 'deposits'"
      >
        {{ opt.label }}
      </button>
    </div>

    <!-- Withdrawals -->
    <section v-if="view === 'withdrawals'" class="mt-4">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="f in STATUS_FILTERS"
          :key="f.label"
          type="button"
          class="glass rounded-full px-3 py-1 text-xs"
          :class="
            status === f.value
              ? '!border-(--color-accent) text-(--color-ink)'
              : 'text-(--color-ink-dim)'
          "
          @click="status = f.value"
        >
          {{ f.label }}
        </button>
      </div>

      <div
        v-if="withdrawals.isPending.value"
        class="mt-4 h-32 animate-pulse rounded-lg bg-white/4"
      />
      <p v-else-if="withdrawals.error.value" class="mt-4 text-sm text-(--color-loss)">
        {{ withdrawals.error.value.message }}
      </p>
      <p
        v-else-if="(withdrawals.data.value ?? []).length === 0"
        class="mt-4 text-sm text-(--color-ink-dim)"
      >
        Keine Auszahlungen in dieser Ansicht.
      </p>
      <div v-else class="mt-4 overflow-x-auto">
        <table class="w-full min-w-[720px] text-left text-sm">
          <thead class="text-xs text-(--color-ink-faint)">
            <tr>
              <th class="py-2 pr-3 font-medium">Nutzer</th>
              <th class="py-2 pr-3 font-medium">Betrag</th>
              <th class="py-2 pr-3 font-medium">An</th>
              <th class="py-2 pr-3 font-medium">Status</th>
              <th class="py-2 pr-3 font-medium">Erstellt</th>
              <th class="py-2 font-medium"><span class="sr-only">Aktionen</span></th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/5">
            <tr v-for="w in withdrawals.data.value" :key="w.id">
              <td class="py-2.5 pr-3">{{ w.username ?? w.user_id.slice(0, 8) }}</td>
              <td class="tabular py-2.5 pr-3 font-(family-name:--font-mono)">
                {{ formatUsdc(w.amount) }}
              </td>
              <td class="py-2.5 pr-3 font-(family-name:--font-mono) text-xs">
                {{ truncateAddress(w.destination) }}
              </td>
              <td class="py-2.5 pr-3">
                <span class="rounded-full px-2 py-0.5 text-xs" :class="tone(w.status)">
                  {{ WITHDRAWAL_STATUS_LABELS[w.status] }}
                </span>
                <p v-if="w.error" class="mt-1 max-w-56 truncate text-xs text-(--color-loss)">
                  {{ w.error }}
                </p>
              </td>
              <td class="py-2.5 pr-3 text-xs text-(--color-ink-dim)">
                {{ formatAgo(w.created_at) }}
              </td>
              <td class="py-2.5 text-right whitespace-nowrap">
                <template v-if="w.status === 'held'">
                  <Btn size="sm" @click="openDialog(w, 'approve')">Freigeben</Btn>
                  <Btn size="sm" variant="danger" @click="openDialog(w, 'reject')">Ablehnen</Btn>
                </template>
                <a
                  v-else-if="w.signature"
                  :href="explorerTxUrl(w.signature)"
                  target="_blank"
                  rel="noopener"
                  class="text-xs text-(--color-ink-faint) underline hover:text-(--color-ink)"
                >
                  Explorer
                </a>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- Deposits -->
    <section v-else class="mt-4">
      <div v-if="deposits.isPending.value" class="h-32 animate-pulse rounded-lg bg-white/4" />
      <p v-else-if="deposits.error.value" class="text-sm text-(--color-loss)">
        {{ deposits.error.value.message }}
      </p>
      <p
        v-else-if="(deposits.data.value ?? []).length === 0"
        class="text-sm text-(--color-ink-dim)"
      >
        Noch keine Einzahlungen.
      </p>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[640px] text-left text-sm">
          <thead class="text-xs text-(--color-ink-faint)">
            <tr>
              <th class="py-2 pr-3 font-medium">Nutzer</th>
              <th class="py-2 pr-3 font-medium">Betrag</th>
              <th class="py-2 pr-3 font-medium">Adresse</th>
              <th class="py-2 pr-3 font-medium">Status</th>
              <th class="py-2 font-medium">Erstellt</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-white/5">
            <tr v-for="d in deposits.data.value" :key="d.id">
              <td class="py-2.5 pr-3">{{ d.username ?? d.user_id.slice(0, 8) }}</td>
              <td class="tabular py-2.5 pr-3 font-(family-name:--font-mono)">
                {{ formatUsdc(d.amount) }}
              </td>
              <td class="py-2.5 pr-3 font-(family-name:--font-mono) text-xs">
                {{ truncateAddress(d.deposit_address) }}
              </td>
              <td class="py-2.5 pr-3 text-xs">
                <a
                  v-if="d.sweep_signature"
                  :href="explorerTxUrl(d.sweep_signature)"
                  target="_blank"
                  rel="noopener"
                  class="underline hover:text-(--color-ink)"
                >
                  {{ DEPOSIT_LABELS[d.status] }}
                </a>
                <template v-else>{{ DEPOSIT_LABELS[d.status] }}</template>
                <p v-if="d.error" class="mt-1 max-w-56 truncate text-(--color-loss)">
                  {{ d.error }}
                </p>
              </td>
              <td class="py-2.5 text-xs text-(--color-ink-dim)">{{ formatAgo(d.created_at) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AdminActionDialog
      :open="mode !== null"
      :title="dialogTitle"
      :body="
        target
          ? `An ${truncateAddress(target.destination)} · Nutzer ${target.username ?? target.user_id.slice(0, 8)}`
          : null
      "
      :confirm-label="mode === 'approve' ? 'Freigeben' : 'Ablehnen und zurückbuchen'"
      :require-reason="mode === 'reject'"
      :destructive="mode === 'reject'"
      :busy="action.isPending.value"
      :error="dialogError"
      @confirm="confirm"
      @cancel="mode = null"
    />
  </div>
</template>
