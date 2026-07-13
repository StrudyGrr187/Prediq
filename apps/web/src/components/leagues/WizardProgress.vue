<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  /** 1-based current step. */
  step: number
  total: number
  /** Short label for the current step, e.g. "Name". */
  stepLabel: string
}>()

const bars = computed(() => Array.from({ length: props.total }, (_, i) => i < props.step))
</script>

<template>
  <div
    class="flex flex-col gap-2"
    role="progressbar"
    :aria-valuenow="step"
    :aria-valuemin="1"
    :aria-valuemax="total"
    :aria-label="`Schritt ${step} von ${total}`"
  >
    <div class="flex gap-1.5">
      <span
        v-for="(filled, i) in bars"
        :key="i"
        class="h-1 flex-1 rounded-full transition-colors duration-(--duration-base)"
        :class="filled ? 'bg-(--color-accent)' : 'bg-white/10'"
      />
    </div>
    <p class="font-(family-name:--font-mono) text-xs text-(--color-ink-dim)">
      Schritt {{ step }} von {{ total }} · {{ stepLabel }}
    </p>
  </div>
</template>
