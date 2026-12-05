<script setup lang="ts">
import { ref } from 'vue'
import { formatUsdc, type AdminLeague } from '@prediq/shared'
import { adminApi, AdminError, LEAGUE_STATUS_LABELS } from '@/lib/admin'
import { useAdminAction, useAdminLeagues } from '@/composables/useAdmin'
import { formatAgo } from '@/lib/format'
import Btn from '@/components/Btn.vue'
import AdminActionDialog from './AdminActionDialog.vue'

const status = ref<string | null>(null)
const leagues = useAdminLeagues(status)
const action = useAdminAction()

const FILTERS: { value: string | null; label: string }[] = [
  { value: null, label: 'Alle' },
  { value: 'open', label: 'Offen' },
  { value: 'live', label: 'Live' },
  { value: 'settled', label: 'Abgerechnet' },
  { value: 'cancelled', label: 'Abgesagt' },
]

const target = ref<AdminLeague | null>(null)
const dialogError = ref<string | null>(null)
const lifecycleMessage = ref<string | null>(null)

function canCancel(l: AdminLeague): boolean {
  return l.custody === 'ledger' && ['draft', 'open', 'live'].includes(l.status)
}

async function confirmCancel(reason: string) {
  const l = target.value
  if (!l) return
  dialogError.value = null
  try {
    await action.mutateAsync(() => adminApi.cancelLeague(l.id, reason))
    target.value = null
  } catch (e) {
    dialogError.value = e instanceof AdminError ? e.message : 'Hat nicht geklappt.'
  }
}

async function runLifecycle() {
  lifecycleMessage.value = null
  try {
    const result = await action.mutateAsync(() => adminApi.runLifecycle())
    lifecycleMessage.value = `Erledigt: ${JSON.stringify(result)}`
  } catch (e) {
    lifecycleMessage.value = e instanceof AdminError ? e.message : 'Hat nicht geklappt.'
  }
}
</script>

<template>
  <div>
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="f in FILTERS"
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
      <Btn size="sm" variant="secondary" :loading="action.isPending.value" @click="runLifecycle">
        Lifecycle jetzt ausführen
      </Btn>
    </div>
    <p
      v-if="lifecycleMessage"
      class="mt-2 font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
    >
      {{ lifecycleMessage }}
    </p>

    <div v-if="leagues.isPending.value" class="mt-4 h-32 animate-pulse rounded-lg bg-white/4" />
    <p v-else-if="leagues.error.value" class="mt-4 text-sm text-(--color-loss)">
      {{ leagues.error.value.message }}
    </p>
    <p
      v-else-if="(leagues.data.value ?? []).length === 0"
      class="mt-4 text-sm text-(--color-ink-dim)"
    >
      Keine Ligen in dieser Ansicht.
    </p>
    <div v-else class="mt-4 overflow-x-auto">
      <table class="w-full min-w-[820px] text-left text-sm">
        <thead class="text-xs text-(--color-ink-faint)">
          <tr>
            <th class="py-2 pr-3 font-medium">Liga</th>
            <th class="py-2 pr-3 font-medium">Status</th>
            <th class="py-2 pr-3 font-medium">Einsatz</th>
            <th class="py-2 pr-3 font-medium">Topf</th>
            <th class="py-2 pr-3 font-medium">Mitglieder</th>
            <th class="py-2 pr-3 font-medium">Spieltage</th>
            <th class="py-2 pr-3 font-medium">Start</th>
            <th class="py-2 font-medium"><span class="sr-only">Aktionen</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-white/5">
          <tr v-for="l in leagues.data.value" :key="l.id">
            <td class="max-w-56 py-2.5 pr-3">
              <RouterLink :to="`/ligen/${l.id}`" class="block truncate font-medium hover:underline">
                {{ l.name }}
              </RouterLink>
              <p class="truncate text-xs text-(--color-ink-faint)">
                {{ l.creator_username ?? '—' }} · {{ l.competition_name ?? 'ohne Wettbewerb' }}
                <template v-if="l.custody === 'onchain'"> · on-chain (alt)</template>
              </p>
            </td>
            <td class="py-2.5 pr-3 text-xs">{{ LEAGUE_STATUS_LABELS[l.status] ?? l.status }}</td>
            <td class="tabular py-2.5 pr-3 font-(family-name:--font-mono) text-xs">
              {{ l.buy_in_lamports > 0 ? formatUsdc(l.buy_in_lamports) : '—' }}
            </td>
            <td class="tabular py-2.5 pr-3 font-(family-name:--font-mono) text-xs">
              {{ l.pool > 0 ? formatUsdc(l.pool) : '—' }}
            </td>
            <td class="tabular py-2.5 pr-3 text-xs">{{ l.members }}</td>
            <td class="py-2.5 pr-3 text-xs">
              {{ l.matchday_from !== null ? `${l.matchday_from}–${l.matchday_to}` : '—' }}
            </td>
            <td class="py-2.5 pr-3 text-xs text-(--color-ink-dim)">
              {{ l.lock_at ? formatAgo(l.lock_at) : '—' }}
            </td>
            <td class="py-2.5 text-right">
              <Btn v-if="canCancel(l)" size="sm" variant="danger" @click="target = l">Absagen</Btn>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <AdminActionDialog
      :open="target !== null"
      :title="target ? `„${target.name}“ absagen?` : ''"
      body="Alle Einsätze gehen sofort zurück an die Mitglieder. Das lässt sich nicht rückgängig machen."
      confirm-label="Absagen und erstatten"
      destructive
      :busy="action.isPending.value"
      :error="dialogError"
      @confirm="confirmCancel"
      @cancel="target = null"
    />
  </div>
</template>
