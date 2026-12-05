<script setup lang="ts">
import { computed } from 'vue'
import { formatUsdc, type SystemHealth } from '@prediq/shared'
import { useAdminOverview } from '@/composables/useAdmin'
import { formatAgo } from '@/lib/format'

const overview = useAdminOverview()
const health = computed(() => overview.data.value?.health ?? null)
const kpis = computed(() => overview.data.value?.kpis ?? null)

const INVARIANT_LABELS: Record<string, string> = {
  unbalanced_transactions: 'Buchungen ohne Ausgleich',
  transactions_without_entries: 'Buchungen ohne Zeilen',
  balance_drift: 'Saldo-Abweichungen',
  negative_accounts: 'Negative Konten',
  pending_mismatch: 'Offene Auszahlungen ≠ Sperrkonto',
  closed_pools_with_balance: 'Abgeschlossene Töpfe mit Rest',
  pool_member_mismatch: 'Topf ≠ Einsätze',
}

/** Plain-language list of everything that needs attention right now. */
const issues = computed(() => {
  const h: SystemHealth | null = health.value
  if (!h) return []
  const list: string[] = []
  for (const [key, label] of Object.entries(INVARIANT_LABELS)) {
    const value = (h.invariants as Record<string, unknown>)[key]
    if (typeof value === 'number' && value > 0) list.push(`${label}: ${value}`)
  }
  for (const job of h.jobs) {
    if (job.critical && job.stale)
      list.push(`Job „${job.job}“ läuft nicht (zuletzt ok ${formatAgo(job.last_ok)})`)
  }
  if (h.stuck_withdrawals > 0) list.push(`${h.stuck_withdrawals} Auszahlung(en) hängen`)
  if (h.stuck_deposits > 0) list.push(`${h.stuck_deposits} Einzahlung(en) hängen`)
  return list
})

const tiles = computed(() => {
  const k = kpis.value
  if (!k) return []
  return [
    { label: 'Nutzer', value: String(k.users), sub: `+${k.users_24h} in 24 Std.` },
    {
      label: 'Ligen',
      value: `${k.leagues_open} / ${k.leagues_live}`,
      sub: `offen / live · ${k.leagues_settled} abgerechnet`,
    },
    { label: 'Ligen mit Einsatz', value: String(k.paid_leagues), sub: 'gesamt' },
    { label: 'Tipps', value: String(k.predictions_24h), sub: 'in 24 Std.' },
    { label: 'Einsätze', value: formatUsdc(k.buy_in_volume_24h), sub: 'in 24 Std.' },
    {
      label: 'Ein- / Auszahlungen',
      value: `${k.deposits_24h} / ${k.withdrawals_24h}`,
      sub: 'abgeschlossen in 24 Std.',
    },
  ]
})
</script>

<template>
  <div class="flex flex-col gap-6">
    <div v-if="overview.isPending.value" class="glass h-24 animate-pulse rounded-(--radius-card)" />
    <p v-else-if="overview.error.value" class="text-sm text-(--color-loss)">
      {{ overview.error.value.message }}
    </p>

    <template v-else-if="health && kpis">
      <!-- Status -->
      <section
        class="rounded-(--radius-card) border p-5"
        :class="
          health.ok && issues.length === 0
            ? 'border-(--color-win)/30 bg-(--color-win)/8'
            : 'border-(--color-loss)/35 bg-(--color-loss)/10'
        "
        aria-live="polite"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="font-semibold">
            {{ health.ok && issues.length === 0 ? 'Alles im grünen Bereich' : 'Bitte prüfen' }}
          </h2>
          <span class="text-xs text-(--color-ink-faint)">
            Geprüft {{ formatAgo(health.checked_at) }}
          </span>
        </div>
        <ul v-if="issues.length > 0" class="mt-3 list-disc space-y-1 pl-5 text-sm">
          <li v-for="issue in issues" :key="issue">{{ issue }}</li>
        </ul>
        <p v-if="health.withdrawals_waiting_approval > 0" class="mt-3 text-sm">
          {{ health.withdrawals_waiting_approval }} Auszahlung(en) warten auf Freigabe.
        </p>
      </section>

      <!-- KPIs -->
      <section class="grid grid-cols-2 gap-3 lg:grid-cols-3" aria-label="Kennzahlen">
        <div v-for="t in tiles" :key="t.label" class="glass rounded-(--radius-card) p-4">
          <p class="text-xs text-(--color-ink-faint)">{{ t.label }}</p>
          <p class="tabular mt-1 font-(family-name:--font-mono) text-xl font-semibold">
            {{ t.value }}
          </p>
          <p class="mt-0.5 text-xs text-(--color-ink-dim)">{{ t.sub }}</p>
        </div>
      </section>

      <div class="grid gap-6 lg:grid-cols-2">
        <!-- Liabilities -->
        <section class="glass rounded-(--radius-card) p-5" aria-labelledby="liab-title">
          <h2 id="liab-title" class="font-semibold">Verbindlichkeiten</h2>
          <p class="mt-1 text-xs text-(--color-ink-faint)">
            Was wir Nutzern schulden ({{ health.liabilities.asset }}). Deckung durch die Kasse prüft
            der Health-Check.
          </p>
          <dl class="mt-4 space-y-2 text-sm">
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">Guthaben der Nutzer</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.user_balances) }}
              </dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">In Liga-Töpfen</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.league_pools) }}
              </dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">Offene Auszahlungen</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.pending_withdrawals) }}
              </dd>
            </div>
            <div class="flex justify-between border-t border-white/8 pt-2 font-semibold">
              <dt>Gesamt</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.total_liabilities) }}
              </dd>
            </div>
            <div class="flex justify-between pt-2 text-xs">
              <dt class="text-(--color-ink-faint)">Netto eingezahlt</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.deposited_net) }}
              </dd>
            </div>
            <div class="flex justify-between text-xs">
              <dt class="text-(--color-ink-faint)">Test-Guthaben ausgegeben</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.faucet_issued) }}
              </dd>
            </div>
            <div class="flex justify-between text-xs">
              <dt class="text-(--color-ink-faint)">Korrekturen netto</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc(health.liabilities.adjustments_net) }}
              </dd>
            </div>
          </dl>
        </section>

        <!-- Jobs -->
        <section class="glass rounded-(--radius-card) p-5" aria-labelledby="jobs-title">
          <h2 id="jobs-title" class="font-semibold">Hintergrund-Jobs</h2>
          <ul class="mt-3 divide-y divide-white/5 text-sm">
            <li
              v-for="job in health.jobs"
              :key="job.job"
              class="flex items-center justify-between gap-3 py-2"
            >
              <div class="min-w-0">
                <p class="font-(family-name:--font-mono) text-xs">{{ job.job }}</p>
                <p v-if="job.last_error" class="truncate text-xs text-(--color-loss)">
                  {{ job.last_error }}
                </p>
              </div>
              <span
                class="shrink-0 rounded-full px-2 py-0.5 text-xs"
                :class="
                  job.stale
                    ? job.critical
                      ? 'bg-(--color-loss)/15 text-(--color-loss)'
                      : 'bg-white/6 text-(--color-ink-dim)'
                    : 'bg-(--color-win)/15 text-(--color-win)'
                "
              >
                {{ job.last_ok ? formatAgo(job.last_ok) : 'nie' }}
              </span>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </div>
</template>
