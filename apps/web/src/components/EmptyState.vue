<script setup lang="ts">
defineProps<{ title: string; description?: string }>()
</script>

<template>
  <div class="glass flex flex-col items-center rounded-(--radius-card) px-6 py-14 text-center">
    <div
      class="flex size-12 items-center justify-center rounded-full bg-(--color-accent-soft) text-(--color-accent)"
    >
      <slot name="icon">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.7"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
          aria-hidden="true"
        >
          <path d="M12 3v18M3 12h18" />
        </svg>
      </slot>
    </div>
    <h2 class="mt-4 font-(family-name:--font-display) text-lg font-semibold">{{ title }}</h2>
    <p v-if="description" class="mt-1.5 max-w-sm text-sm text-(--color-ink-dim)">
      {{ description }}
    </p>
    <div class="mt-6">
      <slot name="action" />
    </div>
  </div>
</template>
