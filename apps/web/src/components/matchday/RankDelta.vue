<script setup lang="ts">
import { computed } from 'vue'
import type { RankDirection } from '@prediq/shared'

const props = defineProps<{
  direction: RankDirection
  /** Absolute number of places moved, for the tooltip / screen reader. */
  places?: number
}>()

const CONFIG: Record<RankDirection, { glyph: string; class: string; label: string }> = {
  up: { glyph: '▲', class: 'text-(--color-win)', label: 'Plätze gutgemacht' },
  down: { glyph: '▼', class: 'text-(--color-loss)', label: 'Plätze verloren' },
  new: { glyph: '•', class: 'text-(--color-accent)', label: 'neu in der Wertung' },
  same: { glyph: '–', class: 'text-(--color-ink-faint)', label: 'unverändert' },
}

const config = computed(() => CONFIG[props.direction])

const srText = computed(() =>
  props.places && (props.direction === 'up' || props.direction === 'down')
    ? `${props.places} ${config.value.label}`
    : config.value.label,
)
</script>

<template>
  <span
    class="tabular inline-flex items-center gap-0.5 font-(family-name:--font-mono) text-xs"
    :class="config.class"
    :title="srText"
  >
    <span aria-hidden="true">{{ config.glyph }}</span>
    <span v-if="places && (direction === 'up' || direction === 'down')">{{ places }}</span>
    <span class="sr-only">{{ srText }}</span>
  </span>
</template>
