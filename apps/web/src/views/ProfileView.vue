<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import EmptyState from '@/components/EmptyState.vue'
import WalletButton from '@/components/WalletButton.vue'

const auth = useAuthStore()
const copied = ref(false)

async function copyAddress() {
  if (!auth.user) return
  await navigator.clipboard.writeText(auth.user.wallet_address)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}
</script>

<template>
  <div>
    <h1 class="font-(family-name:--font-display) text-2xl font-semibold md:text-3xl">Profil</h1>
    <p class="mt-1 text-sm text-(--color-ink-dim)">
      Deine Tipp-Historie und Stats — ab Phase 4 richtig ausgebaut.
    </p>

    <div class="mt-8">
      <div v-if="auth.user" class="glass rounded-(--radius-card) p-6 md:p-8">
        <div class="flex items-center gap-4">
          <div
            class="size-14 rounded-full bg-gradient-to-br from-(--color-accent) to-(--color-accent)/30"
            aria-hidden="true"
          />
          <div>
            <p class="font-(family-name:--font-display) text-lg font-semibold">
              {{ auth.user.username ?? 'Anonymer Tipper' }}
            </p>
            <button
              type="button"
              class="mt-0.5 flex items-center gap-1.5 font-(family-name:--font-mono) text-xs text-(--color-ink-dim) transition-colors duration-(--duration-fast) hover:text-(--color-ink)"
              :title="copied ? 'Kopiert' : 'Adresse kopieren'"
              @click="copyAddress"
            >
              {{ auth.user.wallet_address }}
              <span v-if="copied" class="text-(--color-win)">✓</span>
            </button>
          </div>
        </div>
      </div>

      <EmptyState
        v-else
        title="Nicht angemeldet"
        description="Verbinde deine Wallet und melde dich mit einer kostenlosen Signatur an."
      >
        <template #action>
          <div class="min-w-52">
            <WalletButton />
          </div>
        </template>
      </EmptyState>
    </div>
  </div>
</template>
