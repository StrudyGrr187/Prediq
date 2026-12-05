<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ close: [] }>()

const auth = useAuthStore()
const wallet = useWalletStore()
const route = useRoute()

const email = ref('')
const emailSent = ref(false)
const busy = ref<'google' | 'email' | 'wallet' | null>(null)
const localError = ref<string | null>(null)

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

async function google() {
  busy.value = 'google'
  localError.value = null
  try {
    await auth.signInWithGoogle(route.fullPath)
  } catch {
    localError.value = auth.error ?? 'Google-Anmeldung ist gerade nicht verfügbar.'
    busy.value = null
  }
}

async function sendLink() {
  if (!emailPattern.test(email.value.trim())) {
    localError.value = 'Bitte gib eine gültige E-Mail-Adresse ein.'
    return
  }
  busy.value = 'email'
  localError.value = null
  try {
    await auth.signInWithEmail(email.value.trim(), route.fullPath)
    emailSent.value = true
  } catch {
    localError.value = auth.error
  } finally {
    busy.value = null
  }
}

async function pickWallet(name: string) {
  busy.value = 'wallet'
  localError.value = null
  try {
    await wallet.connect(name)
    await auth.signInWithWallet()
  } catch {
    localError.value = wallet.error ?? auth.error ?? 'Anmeldung mit Wallet abgebrochen.'
  } finally {
    busy.value = null
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      emailSent.value = false
      localError.value = null
      // Retries the provider lookup if it failed at startup (e.g. offline).
      void auth.loadOAuthProviders()
      document.addEventListener('keydown', onKeydown)
    } else {
      document.removeEventListener('keydown', onKeydown)
    }
  },
)

watch(
  () => auth.isAuthenticated,
  (isAuth) => {
    if (isAuth && props.open) emit('close')
  },
)

onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))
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
          aria-labelledby="auth-title"
          class="w-full max-w-sm rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) p-6 shadow-2xl sm:rounded-2xl"
        >
          <div class="flex items-start justify-between">
            <div>
              <h2 id="auth-title" class="font-(family-name:--font-display) text-lg font-semibold">
                Anmelden
              </h2>
              <p class="mt-1 text-sm text-(--color-ink-dim)">
                Ein Konto, {{ auth.googleEnabled ? 'drei' : 'zwei' }} Wege. Kostenlos und ohne
                Passwort.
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

          <template v-if="auth.googleEnabled">
            <button
              type="button"
              class="mt-5 flex w-full items-center justify-center gap-3 rounded-(--radius-control) bg-white px-4 py-2.5 text-sm font-semibold text-neutral-900 transition-opacity duration-(--duration-fast) hover:opacity-90 disabled:opacity-60"
              :disabled="busy !== null"
              @click="google"
            >
              <svg viewBox="0 0 24 24" class="size-4.5" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.3-2.1 3.5-5.2 3.5-8.8Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.2 0 6-1.1 7.9-2.9l-3.9-3c-1.1.7-2.4 1.1-4 1.1-3.1 0-5.7-2.1-6.6-4.9h-4v3.1A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.4 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8l4-3.1Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.4 6.6l4 3.1C6.3 6.9 8.9 4.8 12 4.8Z"
                />
              </svg>
              {{ busy === 'google' ? 'Weiter zu Google …' : 'Mit Google fortfahren' }}
            </button>

            <div class="my-5 flex items-center gap-3 text-xs text-(--color-ink-faint)">
              <span class="h-px flex-1 bg-(--color-glass-border)" />
              oder per E-Mail-Link
              <span class="h-px flex-1 bg-(--color-glass-border)" />
            </div>
          </template>
          <div v-else class="mt-5" />

          <div v-if="emailSent" class="glass rounded-(--radius-control) p-4 text-sm" role="status">
            <p class="font-medium">Prüf dein Postfach.</p>
            <p class="mt-1 text-(--color-ink-dim)">
              Wir haben einen Anmelde-Link an {{ email }} geschickt. Er gilt eine Stunde.
            </p>
          </div>
          <form v-else class="flex gap-2" @submit.prevent="sendLink">
            <label for="auth-email" class="sr-only">E-Mail-Adresse</label>
            <input
              id="auth-email"
              v-model="email"
              type="email"
              autocomplete="email"
              inputmode="email"
              placeholder="du@beispiel.de"
              class="glass min-w-0 flex-1 rounded-(--radius-control) px-3 py-2.5 text-sm outline-none placeholder:text-(--color-ink-faint) focus:border-(--color-accent)/60"
            />
            <button
              type="submit"
              class="rounded-(--radius-control) bg-(--color-accent) px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-(--color-accent-hover) disabled:opacity-60"
              :disabled="busy !== null"
            >
              {{ busy === 'email' ? 'Sende …' : 'Link senden' }}
            </button>
          </form>

          <div class="my-5 flex items-center gap-3 text-xs text-(--color-ink-faint)">
            <span class="h-px flex-1 bg-(--color-glass-border)" />
            oder mit Wallet
            <span class="h-px flex-1 bg-(--color-glass-border)" />
          </div>

          <div class="flex flex-col gap-2">
            <button
              v-for="w in wallet.wallets"
              :key="w.name"
              type="button"
              class="glass flex items-center gap-3 rounded-(--radius-control) px-4 py-2.5 text-left text-sm font-medium transition-colors duration-(--duration-fast) hover:border-(--color-accent)/40 disabled:opacity-50"
              :disabled="busy !== null"
              @click="pickWallet(w.name)"
            >
              <img :src="w.icon" alt="" class="size-5 rounded" />
              <span class="flex-1">{{ w.name }}</span>
              <span v-if="busy === 'wallet'" class="text-xs text-(--color-ink-dim)"
                >Signiere …</span
              >
              <span v-else-if="!w.installed" class="text-xs text-(--color-ink-faint)">
                Nicht installiert
              </span>
            </button>
          </div>

          <p v-if="localError" class="mt-3 text-xs text-(--color-loss)" role="alert">
            {{ localError }}
          </p>
          <p class="mt-5 text-center text-xs text-(--color-ink-faint)">
            Testphase: Es wird nur mit Test-Guthaben gespielt.
          </p>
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
