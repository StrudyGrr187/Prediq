<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatUsdc } from '@prediq/shared'
import { useAuthStore } from '@/stores/auth'
import { useMyWallet } from '@/composables/useWallet'
import { displayName } from '@/lib/format'
import AuthModal from './AuthModal.vue'

/**
 * Account control in the shell: "Anmelden" opens the sign-in modal; signed in
 * it shows the balance (→ Kasse) and the account name with sign-out.
 */
defineProps<{ compact?: boolean }>()

const auth = useAuthStore()
const wallet = useMyWallet()
const modalOpen = ref(false)

const name = computed(() => (auth.user ? displayName(auth.user) : ''))
const balance = computed(() => (wallet.data.value ? formatUsdc(wallet.data.value.balance) : null))
</script>

<template>
  <div :class="compact ? 'flex items-center gap-2' : 'flex flex-col gap-2 px-1'">
    <button
      v-if="!auth.isAuthenticated"
      type="button"
      class="rounded-(--radius-control) bg-(--color-accent) text-sm font-semibold text-white transition-colors duration-(--duration-fast) hover:bg-(--color-accent-hover)"
      :class="compact ? 'px-3 py-2' : 'w-full px-4 py-2.5'"
      @click="modalOpen = true"
    >
      Anmelden
    </button>

    <template v-else>
      <RouterLink
        to="/kasse"
        class="glass flex items-center justify-between gap-2 rounded-(--radius-control) px-3 py-2 text-sm transition-colors duration-(--duration-fast) hover:border-(--color-accent)/40"
        :title="'Kasse öffnen'"
      >
        <span v-if="!compact" class="text-(--color-ink-dim)">Guthaben</span>
        <span class="tabular font-(family-name:--font-mono) font-medium">
          {{ balance ?? '…' }}
        </span>
      </RouterLink>
      <div v-if="!compact" class="flex items-center gap-2">
        <RouterLink
          to="/profil"
          class="min-w-0 flex-1 truncate rounded-(--radius-control) px-3 py-2 text-sm text-(--color-ink-dim) hover:text-(--color-ink)"
        >
          {{ name }}
        </RouterLink>
        <button
          type="button"
          class="glass rounded-(--radius-control) p-2 text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink)"
          title="Abmelden"
          aria-label="Abmelden"
          @click="auth.signOut()"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
            stroke-linecap="round"
            stroke-linejoin="round"
            class="size-4"
            aria-hidden="true"
          >
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
          </svg>
        </button>
      </div>
    </template>

    <AuthModal :open="modalOpen" @close="modalOpen = false" />
  </div>
</template>
