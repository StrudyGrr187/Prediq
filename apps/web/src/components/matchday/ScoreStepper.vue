<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    modelValue: number
    /** Dim the value until the user has actually placed a tip. */
    placed?: boolean
    disabled?: boolean
    /** Accessible name, e.g. "Tore Heim, Borussia Dortmund". */
    label: string
  }>(),
  { placed: true, disabled: false },
)

const emit = defineEmits<{
  'update:modelValue': [value: number]
  interact: []
}>()

const MAX = 99

function clamp(n: number): number {
  if (Number.isNaN(n)) return 0
  return Math.min(MAX, Math.max(0, Math.trunc(n)))
}

const value = computed(() => clamp(props.modelValue))

function set(next: number) {
  if (props.disabled) return
  const clamped = clamp(next)
  emit('update:modelValue', clamped)
  emit('interact')
}

function onInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value.replace(/\D/g, '')
  set(raw === '' ? 0 : Number.parseInt(raw, 10))
}
</script>

<template>
  <div class="flex flex-col items-center gap-1.5">
    <button
      type="button"
      class="flex size-11 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:cursor-not-allowed disabled:opacity-40"
      :disabled="disabled || value >= MAX"
      :aria-label="`${label} erhöhen`"
      @click="set(value + 1)"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-4"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M12 5v14M5 12h14" />
      </svg>
    </button>

    <input
      :value="value"
      type="text"
      inputmode="numeric"
      pattern="[0-9]*"
      maxlength="2"
      :disabled="disabled"
      :aria-label="label"
      class="tabular w-14 rounded-(--radius-control) bg-transparent text-center font-(family-name:--font-mono) text-3xl font-semibold tabular-nums transition-[color] duration-(--duration-fast) focus:outline-none focus-visible:ring-2 focus-visible:ring-(--color-accent) disabled:cursor-not-allowed md:text-4xl"
      :class="placed ? 'text-(--color-ink)' : 'text-(--color-ink-faint)'"
      @input="onInput"
    />

    <button
      type="button"
      class="flex size-11 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:cursor-not-allowed disabled:opacity-40"
      :disabled="disabled || value <= 0"
      :aria-label="`${label} verringern`"
      @click="set(value - 1)"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-4"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        aria-hidden="true"
      >
        <path d="M5 12h14" />
      </svg>
    </button>
  </div>
</template>
