<script setup lang="ts">
import { computed } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'
import WalletButton from '@/components/WalletButton.vue'

const wallet = useWalletStore()
const auth = useAuthStore()

const steps = computed(() => [
  { label: 'Wallet verbinden', done: wallet.connected },
  { label: 'Mit Signatur anmelden', done: auth.isAuthenticated },
  { label: 'Liga erstellen & Freunde einladen', done: false, phase: 'Phase 1' },
])

const stats = [
  { label: 'Aktive Ligen', value: '0' },
  { label: 'Offene Tipps', value: '0' },
  { label: 'Preispool gesamt', value: '0 $' },
]
</script>

<template>
  <div>
    <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Übersicht</h1>
    <p class="mt-1 text-sm text-(--color-ink-dim)">
      Tippen mit Freunden — der Preispool liegt transparent on-chain.
    </p>

    <div class="mt-8 grid grid-cols-3 gap-3 md:gap-4">
      <div
        v-for="stat in stats"
        :key="stat.label"
        class="glass rounded-(--radius-card) px-4 py-4 md:px-5"
      >
        <p class="text-xs text-(--color-ink-dim)">{{ stat.label }}</p>
        <p class="tabular mt-1.5 font-(family-name:--font-mono) text-xl font-medium md:text-2xl">
          {{ stat.value }}
        </p>
      </div>
    </div>

    <div class="glass mt-4 rounded-(--radius-card) p-6 md:p-8">
      <h2 class="font-(family-name:--font-display) text-lg font-semibold">Leg los</h2>
      <p class="mt-1 text-sm text-(--color-ink-dim)">Drei Schritte bis zur ersten Tipprunde.</p>

      <ol class="mt-6 flex flex-col gap-4">
        <li v-for="(step, i) in steps" :key="step.label" class="flex items-center gap-3">
          <span
            class="flex size-7 items-center justify-center rounded-full text-xs font-semibold transition-colors duration-(--duration-base)"
            :class="
              step.done
                ? 'bg-(--color-win)/15 text-(--color-win)'
                : 'bg-white/6 text-(--color-ink-dim)'
            "
          >
            <svg
              v-if="step.done"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-3.5"
              aria-hidden="true"
            >
              <path d="m4.5 12.5 5 5 10-11" />
            </svg>
            <template v-else>{{ i + 1 }}</template>
          </span>
          <span :class="step.done ? 'text-(--color-ink-dim) line-through' : ''">
            {{ step.label }}
          </span>
          <span
            v-if="step.phase"
            class="rounded-full bg-white/6 px-2 py-0.5 text-[11px] text-(--color-ink-faint)"
          >
            {{ step.phase }}
          </span>
        </li>
      </ol>

      <div v-if="!auth.isAuthenticated" class="mt-7 max-w-56">
        <WalletButton />
      </div>
    </div>
  </div>
</template>
