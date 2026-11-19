<script setup lang="ts">
import { computed } from 'vue'
import type { ChainLeagueState } from '@prediq/shared'
import type { LifecycleAction } from '@/composables/usePool'

/**
 * DEVNET test tooling — env-gated (VITE_DEV_LIFECYCLE), rendered last on the
 * detail view. Deliberately technical (raw on-chain state, target-status labels)
 * as a conscious contrast to the product wording elsewhere. No motion, no reward
 * green. Dashed border on a raised surface signals "not product UI".
 */
const props = defineProps<{
  chainState: ChainLeagueState | null
  onChainAddress: string | null
  /** Which lifecycle action is currently in flight (lock/cancel), if any. */
  lifecyclePending: LifecycleAction | null
  settlePending: boolean
  message: string | null
}>()
const emit = defineEmits<{ lock: []; cancel: []; settle: [] }>()

const busy = computed(() => props.lifecyclePending !== null || props.settlePending)

const actions = computed(() => [
  {
    key: 'lock' as const,
    label: 'Lock',
    target: '→ locked',
    disabled: busy.value || props.chainState !== 'open',
    on: () => emit('lock'),
    loading: props.lifecyclePending === 'lock',
  },
  {
    key: 'settle' as const,
    label: 'Settle (dev)',
    target: '→ settled',
    disabled: busy.value || props.chainState !== 'locked',
    on: () => emit('settle'),
    loading: props.settlePending,
  },
  {
    key: 'cancel' as const,
    label: 'Cancel',
    target: '→ cancelled',
    disabled: busy.value || !(props.chainState === 'open' || props.chainState === 'locked'),
    on: () => emit('cancel'),
    loading: props.lifecyclePending === 'cancel',
  },
])
</script>

<template>
  <section class="mt-16">
    <div class="flex items-center gap-3">
      <div class="h-px flex-1 bg-(--color-glass-border)" />
      <span class="font-(family-name:--font-mono) text-[11px] text-(--color-ink-faint)">
        Ab hier: nur Devnet
      </span>
      <div class="h-px flex-1 bg-(--color-glass-border)" />
    </div>

    <div
      class="mt-4 rounded-(--radius-card) border border-dashed border-(--color-glass-border) bg-(--color-surface-raised) p-5"
    >
      <div class="flex items-center gap-2">
        <span class="size-1.5 rounded-full bg-(--color-accent)" aria-hidden="true" />
        <span
          class="font-(family-name:--font-mono) text-[11px] uppercase tracking-wider text-(--color-ink-faint)"
        >
          Devnet · Test-Werkzeug
        </span>
      </div>

      <p class="tabular mt-3 font-(family-name:--font-mono) text-sm text-(--color-ink-dim)">
        state: <span class="text-(--color-ink)">{{ chainState ?? '—' }}</span>
      </p>
      <p
        v-if="onChainAddress"
        class="tabular mt-1 truncate font-(family-name:--font-mono) text-xs text-(--color-ink-faint)"
      >
        {{ onChainAddress }}
      </p>

      <div class="mt-4 flex flex-wrap gap-2">
        <button
          v-for="a in actions"
          :key="a.key"
          type="button"
          class="glass inline-flex items-center gap-2 rounded-(--radius-control) px-3 py-1.5 font-(family-name:--font-mono) text-xs text-(--color-ink) transition-colors duration-(--duration-fast) hover:border-(--color-accent)/40 disabled:cursor-not-allowed disabled:opacity-40"
          :disabled="a.disabled"
          @click="a.on"
        >
          <svg
            v-if="a.loading"
            class="size-3 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="3" opacity="0.25" />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              stroke="currentColor"
              stroke-width="3"
              stroke-linecap="round"
            />
          </svg>
          <span>{{ a.label }}</span>
          <span class="text-(--color-ink-faint)">{{ a.target }}</span>
        </button>
      </div>

      <p
        v-if="message"
        class="tabular mt-3 font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
      >
        {{ message }}
      </p>
    </div>
  </section>
</template>
