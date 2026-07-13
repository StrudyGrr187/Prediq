<script setup lang="ts">
import { ref, watch } from 'vue'
import { AnimatePresence, motion, useReducedMotion } from 'motion-v'
import type { RankDirection } from '@prediq/shared'
import GradientAvatar from '@/components/GradientAvatar.vue'
import RankDelta from './RankDelta.vue'
import TiebreakerExplainer from './TiebreakerExplainer.vue'

const props = defineProps<{
  rank: number | null
  direction: RankDirection
  places?: number
  name: string
  walletAddress: string
  username: string | null
  points: number
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
  predictedCount: number
  isMe: boolean
}>()

const reduced = useReducedMotion()
const expanded = ref(false)
const EASE_SPRING: [number, number, number, number] = [0.32, 0.72, 0.24, 1]

// Floating "+N" pulse when points climb between scoring runs.
const gain = ref<number | null>(null)
watch(
  () => props.points,
  (next, prev) => {
    if (prev !== undefined && next > prev) {
      gain.value = next - prev
      setTimeout(() => (gain.value = null), 1100)
    }
  },
)
</script>

<template>
  <div
    class="rounded-(--radius-control) transition-colors duration-(--duration-fast)"
    :class="
      isMe
        ? 'border-l-2 border-(--color-accent) bg-(--color-accent-soft)/40'
        : 'border-l-2 border-transparent'
    "
  >
    <button
      type="button"
      class="grid w-full grid-cols-[2rem_1fr_auto_auto] items-center gap-3 rounded-(--radius-control) px-2 py-2.5 text-left transition-colors duration-(--duration-fast) hover:bg-white/4"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      <span
        class="tabular font-(family-name:--font-mono) text-sm"
        :class="rank !== null && rank <= 3 ? 'text-(--color-accent)' : 'text-(--color-ink-dim)'"
      >
        {{ rank ?? '–' }}
      </span>

      <span class="flex min-w-0 items-center gap-2.5">
        <GradientAvatar :seed="walletAddress" :initial="username" :size="32" :label="name" />
        <span class="min-w-0">
          <span class="block truncate text-sm font-medium">{{ name }}</span>
          <span v-if="predictedCount === 0" class="text-[11px] text-(--color-ink-faint)">
            noch nicht getippt
          </span>
        </span>
      </span>

      <RankDelta :direction="direction" :places="places" />

      <span
        class="relative tabular font-(family-name:--font-mono) text-base font-semibold tabular-nums"
      >
        {{ points }}
        <AnimatePresence>
          <motion.span
            v-if="gain !== null"
            :initial="reduced ? { opacity: 0 } : { opacity: 1, y: 0, scale: 1 }"
            :animate="reduced ? { opacity: 0 } : { opacity: 0, y: -14, scale: 1.15 }"
            :transition="{ duration: 0.9, ease: EASE_SPRING }"
            class="absolute -top-1 right-0 font-(family-name:--font-mono) text-xs font-semibold text-(--color-win)"
            aria-hidden="true"
          >
            +{{ gain }}
          </motion.span>
        </AnimatePresence>
      </span>
    </button>

    <TiebreakerExplainer
      v-if="expanded"
      :rank="rank"
      :exact-hits="exactHits"
      :goal-diff-hits="goalDiffHits"
      :tendency-hits="tendencyHits"
    />
  </div>
</template>
