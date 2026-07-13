<script setup lang="ts">
defineProps<{
  name: string
  value: string
  label: string
  description: string
  /** Short points summary, e.g. "4 / 3 / 2". Omitted for the custom option. */
  points?: string | null
  checked: boolean
}>()

const emit = defineEmits<{ select: [value: string] }>()
</script>

<template>
  <label
    class="glass flex cursor-pointer items-start gap-3 rounded-(--radius-control) p-4 transition-[border-color,background-color,opacity] duration-(--duration-fast) has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--color-accent)"
    :class="
      checked
        ? '!border-(--color-accent) !bg-(--color-accent-soft)'
        : 'opacity-70 hover:opacity-100'
    "
  >
    <input
      type="radio"
      class="sr-only"
      :name="name"
      :value="value"
      :checked="checked"
      @change="emit('select', value)"
    />
    <span
      class="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border transition-colors duration-(--duration-fast)"
      :class="checked ? 'border-(--color-accent)' : 'border-(--color-ink-faint)'"
      aria-hidden="true"
    >
      <span v-if="checked" class="size-2 rounded-full bg-(--color-accent)" />
    </span>
    <span class="min-w-0 flex-1">
      <span class="flex items-center justify-between gap-2">
        <span class="font-medium text-(--color-ink)">{{ label }}</span>
        <span
          v-if="points"
          class="tabular font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
        >
          {{ points }}
        </span>
      </span>
      <span class="mt-0.5 block text-sm text-(--color-ink-dim)">{{ description }}</span>
    </span>
  </label>
</template>
