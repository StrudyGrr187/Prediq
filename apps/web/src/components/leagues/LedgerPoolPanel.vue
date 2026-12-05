<script setup lang="ts">
import { computed } from 'vue'
import { formatUsdc, type LeagueMoney } from '@prediq/shared'
import { displayName, formatDateTime } from '@/lib/format'

/**
 * Prize pool of a ledger league: buy-ins sit in the league's pool account and
 * are paid straight into the winners' balances after the last match — no claim.
 */
const props = defineProps<{ money: LeagueMoney; currentUserId: string | null }>()

/** Same rule as settlement: floor per tier, the remainder goes to first place. */
const tiers = computed(() => {
  const { pool, payout_splits: splits } = props.money
  const amounts = splits.map((bps) => Math.floor((pool * bps) / 10_000))
  const rest = pool - amounts.reduce((sum, a) => sum + a, 0)
  if (amounts.length > 0) amounts[0]! += rest
  return splits.map((bps, i) => ({
    position: i + 1,
    percent: Math.round(bps / 100),
    amount: amounts[i]!,
  }))
})

const settled = computed(() => props.money.status === 'settled')
const cancelled = computed(() => props.money.status === 'cancelled')
const range = computed(() => {
  const { matchday_from: from, matchday_to: to } = props.money
  if (from === null || to === null) return null
  return from === to ? `Spieltag ${from}` : `Spieltage ${from}–${to}`
})
const headline = computed(() => {
  if (settled.value) return props.money.payouts.reduce((sum, p) => sum + p.amount, 0)
  if (cancelled.value) return props.money.buy_in * props.money.member_count
  return props.money.pool
})
const myPayout = computed(
  () => props.money.payouts.find((p) => p.user_id === props.currentUserId) ?? null,
)
</script>

<template>
  <section class="glass rounded-(--radius-card) p-5 md:p-6" aria-labelledby="pool-title">
    <!-- Personal outcome first -->
    <div
      v-if="myPayout"
      class="mb-5 rounded-(--radius-control) border border-(--color-win)/30 bg-(--color-win)/10 p-4 text-sm"
      role="status"
    >
      <p class="font-semibold text-(--color-win)">
        Platz {{ myPayout.position }} — du hast {{ formatUsdc(myPayout.amount) }} gewonnen.
      </p>
      <p class="mt-0.5 text-(--color-ink-dim)">
        Ist schon in deiner
        <RouterLink to="/kasse" class="underline hover:text-(--color-ink)">Kasse</RouterLink>.
      </p>
    </div>
    <p
      v-else-if="cancelled && money.refunded"
      class="mb-5 rounded-(--radius-control) bg-white/5 p-4 text-sm text-(--color-ink-dim)"
      role="status"
    >
      Die Liga wurde abgesagt. Dein Einsatz ist zurück in deiner
      <RouterLink to="/kasse" class="underline hover:text-(--color-ink)">Kasse</RouterLink>.
    </p>

    <div class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p id="pool-title" class="text-sm text-(--color-ink-dim)">
          {{ settled ? 'Ausgezahlt' : cancelled ? 'Erstattet' : 'Im Topf' }}
        </p>
        <p class="tabular mt-0.5 font-(family-name:--font-mono) text-3xl font-semibold">
          {{ formatUsdc(headline) }}
        </p>
        <p class="mt-1 text-xs text-(--color-ink-faint)">
          {{ money.member_count }} × {{ formatUsdc(money.buy_in) }} Einsatz
        </p>
      </div>
      <div class="text-right text-xs text-(--color-ink-dim)">
        <p v-if="range">{{ range }}</p>
        <p v-if="money.status === 'open' && money.lock_at">
          Beitritt bis {{ formatDateTime(money.lock_at) }}
        </p>
        <p v-else-if="money.status === 'live' && money.locked_at">
          Läuft seit {{ formatDateTime(money.locked_at) }}
        </p>
        <p v-else-if="settled && money.settled_at">
          Abgerechnet {{ formatDateTime(money.settled_at) }}
        </p>
      </div>
    </div>

    <!-- Settled: real payouts -->
    <ol v-if="settled && money.payouts.length > 0" class="mt-5 flex flex-col gap-2">
      <li
        v-for="p in money.payouts"
        :key="p.user_id"
        class="flex items-center justify-between rounded-(--radius-control) bg-white/4 px-3 py-2 text-sm"
        :class="p.user_id === currentUserId ? '!bg-(--color-win)/10' : ''"
      >
        <span>
          <span class="tabular mr-2 font-(family-name:--font-mono) text-(--color-ink-faint)">
            {{ p.position }}.
          </span>
          {{ displayName({ id: p.user_id, username: p.username, wallet_address: null }) }}
          <span v-if="p.user_id === currentUserId" class="text-xs font-medium text-(--color-win)">
            (du)
          </span>
          <span class="text-xs text-(--color-ink-faint)">· {{ p.points }} Pkt.</span>
        </span>
        <span class="tabular font-(family-name:--font-mono) font-medium text-(--color-win)">
          +{{ formatUsdc(p.amount) }}
        </span>
      </li>
    </ol>

    <!-- Open / live: what each place would get right now -->
    <div v-else-if="!cancelled" class="mt-5 grid grid-cols-3 gap-2">
      <div
        v-for="t in tiers"
        :key="t.position"
        class="rounded-(--radius-control) bg-white/4 px-3 py-2.5 text-center"
      >
        <p class="text-xs text-(--color-ink-faint)">Platz {{ t.position }} · {{ t.percent }} %</p>
        <p class="tabular mt-0.5 font-(family-name:--font-mono) text-sm font-medium">
          {{ formatUsdc(t.amount) }}
        </p>
      </div>
    </div>
    <p v-if="money.status === 'open'" class="mt-3 text-xs text-(--color-ink-faint)">
      Startet mit dem ersten Anpfiff. Sind dann weniger als {{ money.payout_splits.length }}
      dabei, wird die Liga abgesagt und alle bekommen ihren Einsatz zurück.
    </p>
    <p v-else-if="money.status === 'live'" class="mt-3 text-xs text-(--color-ink-faint)">
      Nach dem letzten Spiel wird automatisch ausgezahlt — direkt in die Kasse.
    </p>
  </section>
</template>
