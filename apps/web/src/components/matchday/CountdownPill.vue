<script setup lang="ts">
import { computed } from 'vue'
import { useReducedMotion } from 'motion-v'
import { useCountdown } from '@/composables/useCountdown'

const props = withDefaults(
  defineProps<{
    kickoffAt: string
    /** Optional lead-in, e.g. "schließt in". Hidden once under 15 minutes. */
    prefix?: string
    doneLabel?: string
  }>(),
  { prefix: '', doneLabel: 'Anpfiff' },
)

const reduced = useReducedMotion()
const countdown = useCountdown(() => props.kickoffAt)

const URGENT_MS = 15 * 60 * 1000
const urgent = computed(() => !countdown.value.done && countdown.value.ms <= URGENT_MS)
</script>

<template>
  <span
    class="tabular inline-flex items-center gap-1.5 font-(family-name:--font-mono) text-xs transition-colors duration-(--duration-slow)"
    :class="[
      countdown.done
        ? 'text-(--color-ink-faint)'
        : urgent
          ? 'text-(--color-accent)'
          : 'text-(--color-ink-dim)',
      urgent && !reduced ? 'countdown-pulse' : '',
    ]"
  >
    <template v-if="countdown.done">{{ doneLabel }}</template>
    <template v-else>
      <span v-if="prefix && !urgent" class="text-(--color-ink-faint)">{{ prefix }}</span>
      {{ countdown.label }}
    </template>
  </span>
</template>

<style scoped>
@keyframes countdown-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}
.countdown-pulse {
  animation: countdown-pulse 1.6s var(--ease-spring) infinite;
}
</style>
