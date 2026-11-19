<script setup lang="ts">
import { computed } from 'vue'
import type { CreatePhaseUi } from '@/composables/usePool'
import type { PoolTxCode } from '@/lib/pool'
import { USDC_FAUCET_URL } from '@/lib/pool'
import Btn from '@/components/Btn.vue'

/**
 * Wallet-confirmation sheet for creating a PAID league (not a 5th wizard step).
 * Presentational: the parent drives the create flow and passes the phase. Copy
 * stays product-facing — no rent/PDA/escrow jargon. Backdrop + Escape are
 * guarded while busy so a half-finished create can't be dismissed.
 */
const props = defineProps<{
  open: boolean
  phase: CreatePhaseUi
  errorCode: PoolTxCode | null
}>()
const emit = defineEmits<{ retry: []; close: [] }>()

const busy = computed(
  () =>
    props.phase === 'preparing' ||
    props.phase === 'awaiting_wallet' ||
    props.phase === 'confirming',
)

const statusLine = computed(() => {
  switch (props.phase) {
    case 'preparing':
      return 'Liga wird vorbereitet …'
    case 'confirming':
      return 'Wird bestätigt …'
    default:
      return null
  }
})

const errorLine = computed(() => {
  if (props.phase !== 'error') return null
  switch (props.errorCode) {
    case 'user_rejected':
      return 'Im Wallet abgebrochen — es wurde keine Liga erstellt.'
    case 'insufficient_funds':
      return 'Zu wenig Guthaben für die Netzwerkgebühr.'
    case 'no_wallet':
      return 'Bitte zuerst dein Wallet verbinden.'
    default:
      return 'Hat nicht geklappt. Nochmal versuchen?'
  }
})
const faucetProminent = computed(() => props.errorCode === 'insufficient_funds')

function onBackdrop() {
  if (!busy.value) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="onBackdrop"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Liga erstellen"
          class="w-full max-w-md rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) p-6 shadow-2xl sm:rounded-2xl"
        >
          <!-- Done: green check -->
          <div v-if="phase === 'done'" class="flex flex-col items-center py-4 text-center">
            <span
              class="flex size-14 items-center justify-center rounded-full bg-(--color-win-soft) text-(--color-win)"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linecap="round"
                stroke-linejoin="round"
                class="size-7"
                aria-hidden="true"
              >
                <path d="m4.5 12.5 5 5 10-11" />
              </svg>
            </span>
            <p class="mt-4 font-(family-name:--font-display) text-lg font-semibold">
              Preistopf steht.
            </p>
          </div>

          <!-- Active flow -->
          <div v-else class="flex flex-col items-center py-2 text-center">
            <span
              v-if="busy"
              class="flex size-12 items-center justify-center text-(--color-accent)"
              aria-hidden="true"
            >
              <svg class="size-8 animate-spin" viewBox="0 0 24 24" fill="none">
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  stroke="currentColor"
                  stroke-width="2.5"
                  opacity="0.25"
                />
                <path
                  d="M21 12a9 9 0 0 0-9-9"
                  stroke="currentColor"
                  stroke-width="2.5"
                  stroke-linecap="round"
                />
              </svg>
            </span>

            <h2
              class="mt-3 font-(family-name:--font-display) text-lg font-semibold text-(--color-ink)"
            >
              <template v-if="phase === 'awaiting_wallet'">
                Bestätige die Erstellung in deinem Wallet.
              </template>
              <template v-else-if="statusLine">{{ statusLine }}</template>
              <template v-else>Liga erstellen</template>
            </h2>

            <p v-if="phase === 'awaiting_wallet'" class="mt-2 text-sm text-(--color-ink-dim)">
              Einmalige Bestätigung, um den Preistopf deiner Liga anzulegen.
            </p>

            <!-- Error -->
            <p v-if="errorLine" class="mt-3 text-sm text-(--color-loss)">{{ errorLine }}</p>

            <a
              v-if="faucetProminent"
              :href="USDC_FAUCET_URL"
              target="_blank"
              rel="noopener noreferrer"
              class="glass mt-3 flex w-full items-center justify-between gap-2 rounded-(--radius-control) !border-(--color-accent)/40 px-3 py-2 text-sm"
            >
              <span>Kein Test-Guthaben?</span>
              <span class="font-medium text-(--color-accent)">Test-USDC holen →</span>
            </a>

            <div
              v-if="phase === 'error'"
              class="mt-5 flex w-full flex-col gap-2 sm:flex-row-reverse"
            >
              <Btn variant="primary" block class="sm:w-auto" @click="emit('retry')">
                Nochmal versuchen
              </Btn>
              <Btn variant="ghost" block class="sm:w-auto" @click="emit('close')">Abbrechen</Btn>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-enter-active,
.sheet-leave-active {
  transition: opacity var(--duration-base) var(--ease-spring);
}
.sheet-enter-from,
.sheet-leave-to {
  opacity: 0;
}
</style>
