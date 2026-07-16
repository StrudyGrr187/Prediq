<script setup lang="ts">
import { computed } from 'vue'
import { motion, useReducedMotion } from 'motion-v'
import { formatUsdc, type ClaimVariant } from '@prediq/shared'
import { useCountUp } from '@/composables/useCountUp'
import type { ClaimPhase } from '@/composables/usePool'
import type { PoolTxCode } from '@/lib/pool'
import Btn from '@/components/Btn.vue'

/**
 * One banner, two variants, at the very top of the detail view:
 *  - win:    the caller won a settled league and can claim their prize (GREEN).
 *  - refund: the league was cancelled and the buy-in can be reclaimed (loss).
 * Once claimed it collapses to a quiet "Ausgezahlt · N USDC" row that persists.
 * Colored fills use `!`-overrides so the `.glass` base doesn't eat the tint.
 */
const props = defineProps<{
  variant: ClaimVariant
  /** Prize (win) or buy-in (refund), in USDC base units. */
  amount: number
  claimed: boolean
  phase: ClaimPhase
  errorCode: PoolTxCode | null
}>()
const emit = defineEmits<{ claim: [] }>()

const reduced = useReducedMotion()
const busy = computed(() => props.phase === 'signing' || props.phase === 'confirming')

const counted = useCountUp(() => (props.variant === 'win' ? props.amount : 0), 700)
const winAmountLabel = computed(() => formatUsdc(Math.round(counted.value)))

const headline = computed(() =>
  props.variant === 'win' ? `Du hast ${winAmountLabel.value} gewonnen` : 'Liga kam nicht zustande',
)
const subline = computed(() =>
  props.variant === 'win'
    ? 'Hol dir deinen Gewinn — ein Klick genügt.'
    : `Dein Einsatz von ${formatUsdc(props.amount)} wartet auf dich.`,
)
const cta = computed(() => (props.variant === 'win' ? 'Gewinn abholen' : 'Einsatz zurückholen'))

const surfaceClass = computed(() =>
  props.variant === 'win'
    ? '!border-(--color-win-border) !bg-(--color-win-strong)'
    : '!border-(--color-loss)/35 !bg-(--color-loss)/10',
)
const plateClass = computed(() =>
  props.variant === 'win'
    ? 'bg-(--color-win-soft) text-(--color-win)'
    : 'bg-(--color-loss)/10 text-(--color-loss)',
)

const errorCopy = computed(() => {
  if (props.phase !== 'error' || !props.errorCode) return null
  switch (props.errorCode) {
    case 'user_rejected':
      return 'Im Wallet abgebrochen.'
    case 'insufficient_funds':
      return 'Zu wenig Guthaben für die Netzwerkgebühr.'
    case 'no_wallet':
      return 'Bitte zuerst dein Wallet verbinden.'
    default:
      return 'Hat nicht geklappt. Nochmal versuchen?'
  }
})

const EASE_OUT: [number, number, number, number] = [0, 0, 0.58, 1]

const entry = computed(() =>
  reduced.value
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { duration: 0.15 } }
    : {
        initial: { opacity: 0, scale: 0.96 },
        animate: { opacity: 1, scale: 1 },
        transition: { type: 'spring' as const, stiffness: 320, damping: 28 },
      },
)
// One-shot glow bloom (no loop).
const glow = computed(() =>
  reduced.value
    ? { animate: { opacity: 0 }, transition: { duration: 0 } }
    : { animate: { opacity: [0, 0.5, 0] }, transition: { duration: 0.6, ease: EASE_OUT } },
)
</script>

<template>
  <!-- Claimed: quiet persistent confirmation -->
  <div
    v-if="claimed"
    class="glass flex items-center gap-2 rounded-(--radius-card) px-4 py-3 text-sm"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      class="size-4 text-(--color-win)"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
    <span class="text-(--color-ink-dim)">
      Ausgezahlt ·
      <span class="tabular font-(family-name:--font-mono) text-(--color-ink)">
        {{ formatUsdc(amount) }}
      </span>
    </span>
  </div>

  <!-- Active claim banner -->
  <motion.div
    v-else
    :initial="entry.initial"
    :animate="entry.animate"
    :transition="entry.transition"
    class="glass relative overflow-hidden rounded-(--radius-card) p-5"
    :class="surfaceClass"
  >
    <motion.div
      class="pointer-events-none absolute -inset-px rounded-(--radius-card)"
      :class="variant === 'win' ? 'bg-(--color-win)/25' : 'bg-(--color-loss)/20'"
      :initial="{ opacity: 0 }"
      :animate="glow.animate"
      :transition="glow.transition"
      aria-hidden="true"
    />

    <div class="relative flex items-start gap-4">
      <span
        class="flex size-11 shrink-0 items-center justify-center rounded-(--radius-control)"
        :class="plateClass"
        aria-hidden="true"
      >
        <svg
          v-if="variant === 'win'"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
        >
          <path d="M8 21h8m-4-4v4M6 4h12v5a6 6 0 0 1-12 0V4Z" />
          <path d="M6 4H4v2a3 3 0 0 0 3 3M18 4h2v2a3 3 0 0 1-3 3" />
        </svg>
        <svg
          v-else
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
        >
          <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 5 5v1" />
        </svg>
      </span>

      <div class="min-w-0 flex-1">
        <h2 class="font-(family-name:--font-display) text-lg font-semibold text-(--color-ink)">
          {{ headline }}
        </h2>
        <p class="mt-0.5 text-sm text-(--color-ink-dim)">{{ subline }}</p>
        <p v-if="errorCopy" class="mt-2 text-sm text-(--color-loss)">{{ errorCopy }}</p>

        <div class="mt-4">
          <Btn variant="primary" :loading="busy" @click="emit('claim')">
            {{ busy && phase === 'confirming' ? 'Wird bestätigt …' : cta }}
          </Btn>
        </div>
      </div>
    </div>
  </motion.div>
</template>
