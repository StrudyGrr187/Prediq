<script setup lang="ts">
import { computed } from 'vue'
import { motion, useReducedMotion } from 'motion-v'
import type { SaveState } from '@/composables/useAutoSaveTip'

defineProps<{ state: SaveState }>()
const emit = defineEmits<{ retry: [] }>()

const reduced = useReducedMotion()

/** The saved check pops in; reduced motion just fades it. */
const checkInitial = computed(() => (reduced.value ? { opacity: 0 } : { opacity: 0, scale: 0.8 }))
const checkAnimate = computed(() => (reduced.value ? { opacity: 1 } : { opacity: 1, scale: 1 }))
</script>

<template>
  <div class="flex min-h-6 items-center text-xs" aria-live="polite">
    <!-- dirty: quiet unsaved dot -->
    <span v-if="state === 'dirty'" class="flex items-center gap-1.5 text-(--color-ink-faint)">
      <span class="size-1.5 rounded-full bg-(--color-ink-faint)" aria-hidden="true" />
      <span>nicht gespeichert</span>
    </span>

    <!-- saving -->
    <span v-else-if="state === 'saving'" class="flex items-center gap-1.5 text-(--color-ink-dim)">
      <svg class="size-3.5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" opacity="0.25" />
        <path
          d="M21 12a9 9 0 0 0-9-9"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
        />
      </svg>
      <span>speichere …</span>
    </span>

    <!-- saved: accent pulse check -->
    <span v-else-if="state === 'saved'" class="flex items-center gap-1.5 text-(--color-accent)">
      <motion.span :initial="checkInitial" :animate="checkAnimate" :transition="{ duration: 0.2 }">
        <svg
          viewBox="0 0 24 24"
          class="size-3.5"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </motion.span>
      <span>gespeichert</span>
    </span>

    <!-- error: shake + retry -->
    <button
      v-else-if="state === 'error'"
      type="button"
      class="flex items-center gap-1.5 text-(--color-loss) hover:underline"
      :class="reduced ? '' : 'shake'"
      @click="emit('retry')"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-3.5"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path
          d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"
        />
      </svg>
      <span>Nicht gespeichert – erneut versuchen</span>
    </button>

    <!-- idle: resting check, unobtrusive -->
    <span v-else class="flex items-center gap-1.5 text-(--color-ink-faint)">
      <svg
        viewBox="0 0 24 24"
        class="size-3.5"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M20 6 9 17l-5-5" />
      </svg>
      <span class="sr-only">gespeichert</span>
    </span>
  </div>
</template>

<style scoped>
@keyframes shake {
  0%,
  100% {
    transform: translateX(0);
  }
  25% {
    transform: translateX(-3px);
  }
  75% {
    transform: translateX(3px);
  }
}
.shake {
  animation: shake 0.12s var(--ease-spring) 2;
}
</style>
