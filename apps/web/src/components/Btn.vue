<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
    type?: 'button' | 'submit'
    to?: string
    disabled?: boolean
    loading?: boolean
    block?: boolean
    size?: 'md' | 'sm'
  }>(),
  {
    variant: 'primary',
    type: 'button',
    to: undefined,
    disabled: false,
    loading: false,
    block: false,
    size: 'md',
  },
)

const base =
  'inline-flex items-center justify-center gap-2 rounded-(--radius-control) font-semibold transition-colors duration-(--duration-fast) focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-55'

const sizes: Record<'md' | 'sm', string> = {
  md: 'px-5 py-2.5 text-sm',
  sm: 'px-3.5 py-2 text-sm',
}

const variants: Record<NonNullable<typeof props.variant>, string> = {
  primary: 'bg-(--color-accent) text-white hover:bg-(--color-accent-hover)',
  secondary: 'glass text-(--color-ink) hover:border-(--color-accent)/40',
  ghost: 'text-(--color-ink-dim) hover:bg-white/6 hover:text-(--color-ink)',
  danger: 'text-(--color-loss) hover:bg-(--color-loss)/10',
}

const classes = computed(() => [
  base,
  sizes[props.size],
  variants[props.variant],
  props.block ? 'w-full' : '',
])

const isDisabled = computed(() => props.disabled || props.loading)
</script>

<template>
  <RouterLink v-if="to && !isDisabled" :to="to" :class="classes">
    <slot />
  </RouterLink>
  <button v-else :type="type" :class="classes" :disabled="isDisabled">
    <svg
      v-if="loading"
      class="size-4 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" opacity="0.25" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
      />
    </svg>
    <slot />
  </button>
</template>
