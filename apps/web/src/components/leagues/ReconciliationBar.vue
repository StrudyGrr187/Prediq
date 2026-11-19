<script setup lang="ts">
import { computed } from 'vue'
import Btn from '@/components/Btn.vue'

/**
 * Accent-tinted bar at the top of the detail view when a paid league's escrow
 * exists on-chain but the DB never linked it (create interrupted). One click
 * finishes the link. Retry-loop safe: the caller re-reads state before sending,
 * so an already-linked league resolves to "erledigt" instead of re-firing.
 * Colored fill uses `!`-overrides (cascade learning).
 */
const props = withDefaults(
  defineProps<{
    variant?: 'link' | 'retry'
    pending?: boolean
    error?: string | null
  }>(),
  { variant: 'link', pending: false, error: null },
)
const emit = defineEmits<{ action: [] }>()

const copy = computed(() =>
  props.variant === 'retry'
    ? {
        text: 'Das hat gerade nicht geklappt. Versuch es nochmal.',
        cta: 'Nochmal verknüpfen',
      }
    : {
        text: 'Deine Liga ist fast fertig. Wir verknüpfen den Preistopf — ein Klick.',
        cta: 'Jetzt verknüpfen',
      },
)
</script>

<template>
  <div
    class="glass flex flex-col gap-3 rounded-(--radius-card) px-4 py-3.5 !border-(--color-accent)/30 !bg-(--color-accent-soft) sm:flex-row sm:items-center sm:justify-between"
  >
    <div class="min-w-0">
      <p class="text-sm text-(--color-ink)">{{ copy.text }}</p>
      <p v-if="error" class="mt-1 text-xs text-(--color-loss)">{{ error }}</p>
    </div>
    <Btn variant="secondary" size="sm" class="shrink-0" :loading="pending" @click="emit('action')">
      {{ copy.cta }}
    </Btn>
  </div>
</template>
