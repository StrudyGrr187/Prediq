<script setup lang="ts">
import { computed } from 'vue'
import CountdownPill from './CountdownPill.vue'

const props = defineProps<{
  matchday: number | null
  canPrev: boolean
  canNext: boolean
  openCount: number
  totalCount: number
  /** Kickoff of the next still-open fixture, drives the deadline countdown. */
  nextDeadline: string | null
  /** Every fixture is finished (or called off) — nothing left to watch. */
  isOver?: boolean
}>()

const emit = defineEmits<{ prev: []; next: [] }>()

const title = computed(() => (props.matchday !== null ? `Spieltag ${props.matchday}` : 'Spiele'))
</script>

<template>
  <div
    class="glass sticky top-[52px] z-10 -mx-4 mb-1 flex items-center justify-between gap-3 border-0 border-b border-(--color-glass-border) px-4 py-3 md:top-0 md:mx-0 md:rounded-(--radius-card) md:border md:px-4"
  >
    <div class="flex items-center gap-1.5">
      <button
        type="button"
        class="flex size-9 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:opacity-30 md:hidden"
        :disabled="!canPrev"
        aria-label="Vorheriger Spieltag"
        @click="emit('prev')"
      >
        <svg
          viewBox="0 0 24 24"
          class="size-4"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>

      <h2 class="font-(family-name:--font-display) text-lg font-semibold">{{ title }}</h2>

      <button
        type="button"
        class="flex size-9 items-center justify-center rounded-(--radius-control) text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:bg-white/6 hover:text-(--color-ink) disabled:opacity-30 md:hidden"
        :disabled="!canNext"
        aria-label="Nächster Spieltag"
        @click="emit('next')"
      >
        <svg
          viewBox="0 0 24 24"
          class="size-4"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
      </button>
    </div>

    <div class="flex items-center gap-2 text-xs text-(--color-ink-dim)">
      <span v-if="openCount > 0" class="tabular font-(family-name:--font-mono)">
        Noch {{ openCount }} offen
      </span>
      <span v-else-if="totalCount > 0" class="text-(--color-ink-faint)">
        {{ isOver ? 'Beendet' : 'Läuft' }}
      </span>
      <template v-if="openCount > 0 && nextDeadline">
        <span class="text-(--color-ink-faint)" aria-hidden="true">·</span>
        <CountdownPill :kickoff-at="nextDeadline" prefix="schließt in" />
      </template>
    </div>
  </div>
</template>
