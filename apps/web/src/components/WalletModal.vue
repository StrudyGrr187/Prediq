<script setup lang="ts">
import { watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const wallet = useWalletStore()
const auth = useAuthStore()

async function pick(name: string) {
  try {
    await wallet.connect(name)
    emit('close')
    // One flow: connect -> sign-in. A rejection just leaves the user connected.
    await auth.signInWithWallet().catch(() => undefined)
  } catch {
    // wallet.error is shown inline
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) document.addEventListener('keydown', onKeydown)
    else document.removeEventListener('keydown', onKeydown)
  },
)
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="emit('close')"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Wallet auswählen"
          class="w-full max-w-sm rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) p-6 shadow-2xl sm:rounded-2xl"
        >
          <div class="flex items-start justify-between">
            <div>
              <h2 class="font-(family-name:--font-display) text-lg font-semibold">
                Wallet verbinden
              </h2>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                Anmeldung per Signatur — kostenlos, keine Transaktion.
              </p>
            </div>
            <button
              type="button"
              class="rounded-lg p-1 text-(--color-ink-dim) hover:text-(--color-ink)"
              aria-label="Schließen"
              @click="emit('close')"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.7"
                stroke-linecap="round"
                class="size-5"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>

          <div class="mt-5 flex flex-col gap-2">
            <button
              v-for="w in wallet.wallets"
              :key="w.name"
              type="button"
              class="glass flex items-center gap-3 rounded-(--radius-control) px-4 py-3 text-left text-sm font-medium transition-colors duration-(--duration-fast) hover:border-(--color-accent)/40 disabled:opacity-50"
              :disabled="wallet.connecting"
              @click="pick(w.name)"
            >
              <img :src="w.icon" :alt="''" class="size-6 rounded" />
              <span class="flex-1">{{ w.name }}</span>
              <span v-if="!w.installed" class="text-xs text-(--color-ink-faint)">
                Nicht installiert
              </span>
            </button>
          </div>

          <p v-if="wallet.error" class="mt-3 text-xs text-(--color-loss)">{{ wallet.error }}</p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity var(--duration-base) var(--ease-spring);
}
.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}
</style>
