<script setup lang="ts">
import type { Outcome } from '@prediq/shared'

defineProps<{
  /** Current outcome of the draft score, or null when untipped. */
  outcome: Outcome | null
  disabled?: boolean
  homeLabel: string
  awayLabel: string
}>()

const emit = defineEmits<{ select: [outcome: Outcome] }>()

const chips: { value: Outcome; glyph: string }[] = [
  { value: 'home', glyph: '1' },
  { value: 'draw', glyph: 'X' },
  { value: 'away', glyph: '2' },
]

function ariaLabel(value: Outcome, homeLabel: string, awayLabel: string): string {
  if (value === 'home') return `${homeLabel} gewinnt`
  if (value === 'away') return `${awayLabel} gewinnt`
  return 'Unentschieden'
}
</script>

<template>
  <div class="flex items-center gap-1" role="group" aria-label="Tendenz">
    <button
      v-for="chip in chips"
      :key="chip.value"
      type="button"
      :disabled="disabled"
      :aria-pressed="outcome === chip.value"
      :aria-label="ariaLabel(chip.value, homeLabel, awayLabel)"
      class="tabular flex h-8 min-w-9 items-center justify-center rounded-(--radius-control) px-2.5 font-(family-name:--font-mono) text-sm font-medium transition-colors duration-(--duration-fast) disabled:cursor-not-allowed disabled:opacity-40"
      :class="
        outcome === chip.value
          ? 'bg-(--color-accent-soft) text-(--color-accent)'
          : 'text-(--color-ink-dim) hover:bg-white/6 hover:text-(--color-ink)'
      "
      @click="emit('select', chip.value)"
    >
      {{ chip.glyph }}
    </button>
  </div>
</template>
