<script setup lang="ts">
import { computed } from 'vue'
import { computePayouts, formatUsdc, formatUsdcAmount, type PoolInfo } from '@prediq/shared'
import { useCountUp } from '@/composables/useCountUp'

/**
 * Prize-pool panel shown on the detail view of PAID leagues, above the tabs.
 * Left: the live pool total (mono, tweened). Right: how it pays out — rank 1 in
 * the win colour. Amounts always go through formatUsdc (never base units).
 */
const props = defineProps<{ pool: PoolInfo }>()

const tweenedTotal = useCountUp(() => props.pool.totalPool, 500)
const totalLabel = computed(() => formatUsdcAmount(Math.round(tweenedTotal.value)))

const contribution = computed(() => `${props.pool.memberCount} × ${formatUsdc(props.pool.buyIn)}`)

const ordinals = ['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.', '9.', '10.']

const tiers = computed(() => {
  const payouts = computePayouts(props.pool.totalPool, props.pool.payoutSplits)
  return props.pool.payoutSplits.map((bps, i) => ({
    place: `${ordinals[i] ?? `${i + 1}.`} Platz`,
    percent: `${Math.round(bps / 100)} %`,
    amount: formatUsdc(payouts[i] ?? 0),
    isFirst: i === 0,
  }))
})
</script>

<template>
  <section
    class="glass grid gap-6 rounded-(--radius-card) p-5 sm:grid-cols-2 sm:gap-8 sm:p-6"
    aria-label="Preistopf"
  >
    <!-- Pool total -->
    <div>
      <p class="text-sm font-medium text-(--color-ink-dim)">Preistopf</p>
      <p class="tabular mt-1 font-(family-name:--font-mono) text-4xl font-semibold sm:text-5xl">
        {{ totalLabel }} <span class="text-2xl text-(--color-ink-dim) sm:text-3xl">USDC</span>
      </p>
      <p class="tabular mt-1.5 font-(family-name:--font-mono) text-xs text-(--color-ink-faint)">
        {{ contribution }}
      </p>
    </div>

    <!-- Payout table -->
    <div>
      <p class="text-sm font-medium text-(--color-ink-dim)">So wird ausgezahlt</p>
      <ul class="mt-2 flex flex-col gap-1.5">
        <li
          v-for="tier in tiers"
          :key="tier.place"
          class="flex items-center justify-between gap-3 text-sm"
        >
          <span class="flex items-center gap-2">
            <span class="text-(--color-ink)">{{ tier.place }}</span>
            <span class="tabular font-(family-name:--font-mono) text-xs text-(--color-ink-faint)">
              {{ tier.percent }}
            </span>
          </span>
          <span
            class="tabular font-(family-name:--font-mono) font-medium"
            :class="tier.isFirst ? 'text-(--color-win)' : 'text-(--color-ink)'"
          >
            {{ tier.amount }}
          </span>
        </li>
      </ul>
    </div>
  </section>
</template>
