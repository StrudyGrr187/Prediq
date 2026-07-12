<script setup lang="ts">
import EmptyState from '@/components/EmptyState.vue'
</script>

<template>
  <div>
    <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">
      Meine Ligen
    </h1>
    <p class="mt-1 text-sm text-(--color-ink-dim)">Private Tippspiel-Ligen mit deinen Leuten.</p>

    <div class="mt-8">
      <EmptyState
        title="Noch keine Ligen"
        description="Erstelle eine Liga, leg Buy-in und Punktesystem fest und lade Freunde per Link ein."
      >
        <template #icon>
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
            <path
              d="M8 4h8v2h4v2a5 5 0 0 1-4.2 4.93A5 5 0 0 1 13 15.9V18h3v3H8v-3h3v-2.1a5 5 0 0 1-2.8-2.97A5 5 0 0 1 4 8V6h4V4Z"
            />
          </svg>
        </template>
        <template #action>
          <button
            type="button"
            disabled
            class="cursor-not-allowed rounded-(--radius-control) bg-(--color-accent)/40 px-5 py-2.5 text-sm font-semibold text-white/70"
          >
            Liga erstellen · kommt in Phase 1
          </button>
        </template>
      </EmptyState>
    </div>
  </div>
</template>
