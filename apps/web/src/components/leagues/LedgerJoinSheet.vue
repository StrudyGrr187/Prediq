<script setup lang="ts">
import { computed, ref } from 'vue'
import { formatUsdc, type LeaguePreview } from '@prediq/shared'
import { LeagueError } from '@/lib/leagues'
import { WalletError } from '@/lib/wallet'
import { useJoinLeague } from '@/composables/useLeagues'
import { useMyWallet, useWalletActions } from '@/composables/useWallet'
import Btn from '@/components/Btn.vue'

/**
 * Join a ledger league: the buy-in moves from the balance into the pool in one
 * atomic step — no wallet, no signature, no fee. Short on balance? Top up with
 * test money right here.
 */
const props = defineProps<{ open: boolean; preview: LeaguePreview; code: string }>()
const emit = defineEmits<{ close: []; joined: [leagueId: string] }>()

const wallet = useMyWallet()
const actions = useWalletActions()
const join = useJoinLeague()
const error = ref<string | null>(null)

const buyIn = computed(() => props.preview.buy_in_lamports)
const balance = computed(() => wallet.data.value?.balance ?? null)
const missing = computed(() =>
  balance.value === null ? 0 : Math.max(buyIn.value - balance.value, 0),
)
const faucetReady = computed(() => {
  const f = wallet.data.value?.faucet
  if (!f?.enabled) return false
  return !f.next_claim_at || new Date(f.next_claim_at).getTime() <= Date.now()
})

async function topUp() {
  error.value = null
  try {
    await actions.faucet.mutateAsync()
  } catch (e) {
    error.value = e instanceof WalletError ? e.message : 'Test-Guthaben gerade nicht verfügbar.'
  }
}

async function confirm() {
  error.value = null
  try {
    const leagueId = await join.mutateAsync(props.code)
    emit('joined', leagueId)
  } catch (e) {
    if (e instanceof LeagueError && e.code === 'already_member') {
      emit('joined', props.preview.id)
      return
    }
    error.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center"
        @click.self="emit('close')"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="ledger-join-title"
          class="w-full max-w-sm rounded-t-2xl border border-(--color-glass-border) bg-(--color-surface) p-6 shadow-2xl sm:rounded-2xl"
        >
          <h2
            id="ledger-join-title"
            class="font-(family-name:--font-display) text-lg font-semibold"
          >
            {{ preview.name }} beitreten
          </h2>
          <p class="mt-1 text-sm text-(--color-ink-dim)">
            Dein Einsatz geht sofort in den Topf. Wird die Liga abgesagt, bekommst du ihn zurück.
          </p>

          <dl class="glass mt-5 space-y-2.5 rounded-(--radius-card) p-4 text-sm">
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">Einsatz</dt>
              <dd class="tabular font-(family-name:--font-mono) font-semibold">
                {{ formatUsdc(buyIn) }}
              </dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">Dein Guthaben</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ balance === null ? '…' : formatUsdc(balance) }}
              </dd>
            </div>
            <div class="flex justify-between">
              <dt class="text-(--color-ink-dim)">Topf danach</dt>
              <dd class="tabular font-(family-name:--font-mono)">
                {{ formatUsdc((preview.pool ?? 0) + buyIn) }}
              </dd>
            </div>
          </dl>

          <div
            v-if="missing > 0"
            class="mt-4 rounded-(--radius-control) border border-(--color-glass-border) p-3 text-sm"
          >
            <p>Dir fehlen {{ formatUsdc(missing) }}.</p>
            <div class="mt-3 flex gap-2">
              <Btn
                v-if="faucetReady"
                size="sm"
                :loading="actions.faucet.isPending.value"
                @click="topUp"
              >
                Test-Guthaben holen
              </Btn>
              <Btn size="sm" variant="secondary" to="/kasse">Zur Kasse</Btn>
            </div>
          </div>

          <p v-if="error" class="mt-3 text-sm text-(--color-loss)" role="alert">{{ error }}</p>

          <div class="mt-5 flex gap-2">
            <Btn variant="ghost" block @click="emit('close')">Abbrechen</Btn>
            <Btn
              block
              :loading="join.isPending.value"
              :disabled="balance === null || missing > 0"
              @click="confirm"
            >
              Für {{ formatUsdc(buyIn) }} beitreten
            </Btn>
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
