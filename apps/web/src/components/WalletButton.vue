<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'
import { truncateAddress } from '@/lib/format'
import WalletModal from './WalletModal.vue'

defineProps<{ compact?: boolean }>()

const wallet = useWalletStore()
const auth = useAuthStore()
const modalOpen = ref(false)

async function signIn() {
  try {
    await auth.signInWithWallet()
  } catch {
    // error state is surfaced via auth.error
  }
}
</script>

<template>
  <div :class="compact ? '' : 'px-1'">
    <!-- Not connected -->
    <button
      v-if="!wallet.connected"
      type="button"
      class="w-full rounded-(--radius-control) bg-(--color-accent) px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-(--duration-fast) hover:bg-(--color-accent-hover) disabled:opacity-60"
      :class="compact ? 'w-auto px-3 py-2' : ''"
      :disabled="wallet.connecting"
      @click="modalOpen = true"
    >
      {{ wallet.connecting ? 'Verbinde …' : 'Wallet verbinden' }}
    </button>

    <!-- Connected, not signed in -->
    <div
      v-else-if="!auth.isAuthenticated"
      class="flex flex-col gap-2"
      :class="compact ? 'flex-row items-center' : ''"
    >
      <span
        class="glass rounded-(--radius-control) px-3 py-2 text-center font-(family-name:--font-mono) text-xs text-(--color-ink-dim)"
        :title="wallet.publicKey ?? ''"
      >
        {{ truncateAddress(wallet.publicKey ?? '') }}
      </span>
      <button
        type="button"
        class="rounded-(--radius-control) bg-(--color-accent) px-4 py-2 text-sm font-semibold text-white transition-colors duration-(--duration-fast) hover:bg-(--color-accent-hover) disabled:opacity-60"
        :disabled="auth.signingIn"
        @click="signIn"
      >
        {{ auth.signingIn ? 'Signiere …' : 'Anmelden' }}
      </button>
    </div>

    <!-- Signed in -->
    <div v-else class="flex items-center gap-2">
      <span
        class="glass flex-1 rounded-(--radius-control) px-3 py-2 text-center font-(family-name:--font-mono) text-xs"
        :title="auth.user?.wallet_address"
      >
        {{ truncateAddress(auth.user?.wallet_address ?? '') }}
      </span>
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

    <p v-if="auth.error && !compact" class="mt-2 px-1 text-xs text-(--color-loss)">
      {{ auth.error }}
    </p>

    <WalletModal :open="modalOpen" @close="modalOpen = false" />
  </div>
</template>
