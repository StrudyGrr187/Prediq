<script setup lang="ts">
import { computed } from 'vue'
import { motion, useReducedMotion } from 'motion-v'
import { compareForRank, rankDelta, tokens } from '@prediq/shared'
import type { ScoreRow } from '@/lib/matchday'
import { truncateAddress } from '@/lib/format'
import LeaderboardRow from './LeaderboardRow.vue'

const props = defineProps<{
  rows: ScoreRow[]
  currentUserId: string | null
}>()

const reduced = useReducedMotion()

/** Spring FLIP for reorders; stable :key on user_id so rows never remount. */
const springTransition = computed(() =>
  reduced.value
    ? { duration: 0 }
    : {
        type: 'spring' as const,
        stiffness: tokens.motion.spring.stiffness,
        damping: tokens.motion.spring.damping,
        mass: tokens.motion.spring.mass,
      },
)

const ordered = computed(() => {
  const mapped = props.rows.map((r) => ({
    row: r,
    userId: r.user_id,
    points: r.points,
    exactHits: r.exact_hits,
    goalDiffHits: r.goal_diff_hits,
    tendencyHits: r.tendency_hits,
    predictedCount: r.predicted_count,
  }))
  mapped.sort((a, b) => compareForRank(a, b))
  return mapped.map(({ row }) => {
    const name = row.user.username ?? truncateAddress(row.user.wallet_address)
    return {
      userId: row.user_id,
      rank: row.rank,
      direction: rankDelta(row.previous_rank, row.rank ?? 0),
      places:
        row.previous_rank !== null && row.rank !== null
          ? Math.abs(row.previous_rank - row.rank)
          : undefined,
      name,
      walletAddress: row.user.wallet_address,
      username: row.user.username,
      points: row.points,
      exactHits: row.exact_hits,
      goalDiffHits: row.goal_diff_hits,
      tendencyHits: row.tendency_hits,
      predictedCount: row.predicted_count,
      isMe: row.user_id === props.currentUserId,
    }
  })
})
</script>

<template>
  <div v-if="ordered.length" class="flex flex-col gap-0.5">
    <motion.div
      v-for="entry in ordered"
      :key="entry.userId"
      :layout="!reduced"
      :transition="springTransition"
    >
      <LeaderboardRow v-bind="entry" />
    </motion.div>
  </div>

  <div v-else class="glass rounded-(--radius-card) px-5 py-10 text-center">
    <p class="text-sm text-(--color-ink-dim)">Noch keine Wertung</p>
    <p class="mt-1 text-xs text-(--color-ink-faint)">
      Sobald die ersten Spiele gewertet sind, erscheint hier die Tabelle.
    </p>
  </div>
</template>
