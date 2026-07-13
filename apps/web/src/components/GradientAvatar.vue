<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    /** Deterministic source, e.g. a wallet address or league id. */
    seed: string
    /** Optional single-letter identity mark (e.g. from a username). */
    initial?: string | null
    size?: number
    /** Accessible label; when omitted the avatar is decorative (aria-hidden). */
    label?: string | null
  }>(),
  { size: 40, initial: null, label: null },
)

function hash(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

const gradient = computed(() => {
  const h = hash(props.seed)
  const hueA = h % 360
  const hueB = (hueA + 55 + (h % 40)) % 360
  return `linear-gradient(135deg, hsl(${hueA} 62% 56%), hsl(${hueB} 66% 44%))`
})

const letter = computed(() => (props.initial ? props.initial.slice(0, 1).toUpperCase() : ''))
const fontSize = computed(() => Math.round(props.size * 0.42))
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-full font-(family-name:--font-display) font-semibold text-white/90 ring-1 ring-(--color-glass-border)"
    :style="{
      width: `${size}px`,
      height: `${size}px`,
      background: gradient,
      fontSize: `${fontSize}px`,
    }"
    :role="label ? 'img' : undefined"
    :aria-label="label ?? undefined"
    :aria-hidden="label ? undefined : true"
  >
    {{ letter }}
  </span>
</template>
