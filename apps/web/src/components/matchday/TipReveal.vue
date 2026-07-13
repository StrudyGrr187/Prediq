<script setup lang="ts">
import { computed } from 'vue'
import { AnimatePresence, motion, useReducedMotion } from 'motion-v'
import { classifyHit, type Fixture } from '@prediq/shared'
import type { PredictionRow } from '@/lib/matchday'
import { truncateAddress } from '@/lib/format'
import GradientAvatar from '@/components/GradientAvatar.vue'

const props = defineProps<{
  fixture: Fixture
  myPrediction: PredictionRow | null
  others: PredictionRow[]
}>()

const reduced = useReducedMotion()

const finalResult = computed(() =>
  props.fixture.status === 'finished' ? props.fixture.result : null,
)

function score(row: PredictionRow): string {
  return `${row.predicted_home}:${row.predicted_away}`
}

/** Green only for an exact hit once the match is final, dim otherwise. */
function isExact(row: PredictionRow): boolean {
  const result = finalResult.value
  if (!result) return false
  return (
    classifyHit(
      { home: row.predicted_home, away: row.predicted_away },
      { home: result.home, away: result.away },
    ) === 'exact'
  )
}

function displayName(row: PredictionRow): string {
  return row.user.username ?? truncateAddress(row.user.wallet_address)
}

const sortedOthers = computed(() =>
  [...props.others].sort((a, b) => displayName(a).localeCompare(displayName(b))),
)

const EASE_SPRING: [number, number, number, number] = [0.32, 0.72, 0.24, 1]

function itemTransition(index: number) {
  return reduced.value
    ? { duration: 0.15 }
    : { duration: 0.25, ease: EASE_SPRING, delay: index * 0.04 }
}
const itemInitial = computed(() => (reduced.value ? { opacity: 0 } : { opacity: 0, y: 6 }))
const itemAnimate = computed(() => (reduced.value ? { opacity: 1 } : { opacity: 1, y: 0 }))
</script>

<template>
  <AnimatePresence>
    <motion.div
      :initial="itemInitial"
      :animate="itemAnimate"
      :transition="{ duration: reduced ? 0.15 : 0.25 }"
      class="flex flex-col gap-2"
    >
      <!-- Own tip -->
      <div class="flex items-center gap-2 text-xs">
        <span class="text-(--color-ink-faint)">Dein Tipp</span>
        <span
          v-if="myPrediction"
          class="tabular rounded-full border px-2 py-0.5 font-(family-name:--font-mono) font-medium"
          :class="
            isExact(myPrediction)
              ? 'border-(--color-win)/40 text-(--color-win)'
              : 'border-(--color-glass-border) text-(--color-ink)'
          "
        >
          {{ score(myPrediction) }}
        </span>
        <span v-else class="text-(--color-ink-faint)">nicht getippt</span>
      </div>

      <!-- Others' tips -->
      <ul v-if="sortedOthers.length" class="flex flex-wrap gap-x-4 gap-y-1.5">
        <motion.li
          v-for="(row, index) in sortedOthers"
          :key="row.user_id"
          :initial="itemInitial"
          :animate="itemAnimate"
          :transition="itemTransition(index)"
          class="flex items-center gap-1.5"
        >
          <GradientAvatar
            :seed="row.user.wallet_address"
            :initial="row.user.username"
            :size="18"
            :label="displayName(row)"
          />
          <span
            class="tabular font-(family-name:--font-mono) text-xs"
            :class="isExact(row) ? 'text-(--color-win)' : 'text-(--color-ink-dim)'"
          >
            {{ score(row) }}
          </span>
        </motion.li>
      </ul>
    </motion.div>
  </AnimatePresence>
</template>
