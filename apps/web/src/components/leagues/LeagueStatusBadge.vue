<script setup lang="ts">
import { computed } from 'vue'
import type { LeagueStatus } from '@prediq/shared'

/**
 * Status chip for PAID leagues only (detail header + LeagueCard). Reward states
 * are GREEN, never gold; a non-winner at settled is handled quietly elsewhere
 * (no loss colour). Colored fills use `!`-overrides so a parent `.glass` doesn't
 * eat the tint (cascade learning).
 */
const props = defineProps<{ status: LeagueStatus }>()

interface Chip {
  label: string
  classes: string
  pulse?: boolean
}

const CHIPS: Partial<Record<LeagueStatus, Chip>> = {
  // Paid league whose escrow isn't created yet — neutral grey, never accent/win/loss.
  draft: {
    label: 'Wird eingerichtet',
    classes: 'glass text-(--color-ink-dim)',
    pulse: true,
  },
  open: {
    label: 'Beitritt offen',
    classes: 'glass !bg-(--color-accent-soft) !border-(--color-accent)/30 text-(--color-accent)',
  },
  live: {
    label: 'Läuft',
    classes: 'glass text-(--color-ink-dim)',
  },
  settling: {
    label: 'Auszahlung wird vorbereitet',
    classes: 'glass text-(--color-ink-dim)',
    pulse: true,
  },
  settled: {
    label: 'Abgerechnet',
    classes: 'glass !bg-(--color-win-soft) !border-(--color-win-border) text-(--color-win)',
  },
  cancelled: {
    label: 'Nicht zustande gekommen',
    classes: 'glass !bg-(--color-loss)/12 !border-(--color-loss)/35 text-(--color-loss)',
  },
}

const chip = computed(() => CHIPS[props.status] ?? null)
</script>

<template>
  <span
    v-if="chip"
    class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium"
    :class="chip.classes"
  >
    <span
      v-if="chip.pulse"
      class="size-1.5 animate-pulse rounded-full bg-current"
      aria-hidden="true"
    />
    {{ chip.label }}
  </span>
</template>
