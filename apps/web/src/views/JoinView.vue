<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { LeagueError } from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'
import { useAuthGate } from '@/composables/useAuthGate'
import { useLeaguePreview, useJoinLeague, useMyLeagues } from '@/composables/useLeagues'
import { usePoolInfo } from '@/composables/usePool'
import LeaguePreview from '@/components/leagues/LeaguePreview.vue'
import BuyInSheet from '@/components/leagues/BuyInSheet.vue'
import LedgerJoinSheet from '@/components/leagues/LedgerJoinSheet.vue'
import AuthModal from '@/components/AuthModal.vue'
import Btn from '@/components/Btn.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const gate = useAuthGate()

const code = computed(() => String(route.params.code ?? ''))

const preview = useLeaguePreview(code)
const join = useJoinLeague()
const joinError = ref<string | null>(null)
const buyInSheetOpen = ref(false)
const ledgerSheetOpen = ref(false)

/** Ledger leagues pay from the balance; legacy on-chain leagues keep BuyInSheet. */
const isLedger = computed(() => preview.data.value?.custody === 'ledger')
const isPaid = computed(() => !isLedger.value && (preview.data.value?.buy_in_lamports ?? 0) > 0)
const previewId = computed(() => preview.data.value?.id ?? '')
const pool = usePoolInfo(previewId, {
  enabled: () => isPaid.value && !!preview.data.value?.on_chain_address,
})

// The preview only exists while a league takes members (codes must not reveal
// running leagues). A member opening their own old invite goes to the league.
const myLeagues = useMyLeagues()
watch(
  [() => preview.error.value, () => myLeagues.data.value],
  ([err, mine]) => {
    if (!(err instanceof LeagueError) || err.code !== 'invalid_code' || !mine) return
    const own = mine.find((l) => l.invite_code === code.value)
    if (own) void router.replace(`/ligen/${own.id}`)
  },
  { immediate: true },
)

const previewErrorCopy = computed(() => {
  const err = preview.error.value
  if (!err) return null
  if (err instanceof LeagueError && err.code === 'invalid_code') {
    return 'Diesen Code kennen wir nicht – oder die Liga hat schon begonnen.'
  }
  return err instanceof LeagueError ? err.message : 'Konnte die Liga nicht laden.'
})

function onJoin() {
  joinError.value = null
  if (isLedger.value) {
    gate.run(() => {
      ledgerSheetOpen.value = true
    })
    return
  }
  // Paid: gate auth, then open the buy-in sheet (never an optimistic join).
  if (isPaid.value) {
    gate.run(() => {
      buyInSheetOpen.value = true
    })
    return
  }
  gate.run(doJoin)
}

async function doJoin() {
  joinError.value = null
  try {
    const leagueId = await join.mutateAsync(code.value)
    void router.push(`/ligen/${leagueId}`)
  } catch (e) {
    if (e instanceof LeagueError && e.code === 'already_member' && preview.data.value) {
      void router.push(`/ligen/${preview.data.value.id}`)
      return
    }
    joinError.value = e instanceof Error ? e.message : 'Hat nicht geklappt. Nochmal versuchen?'
  }
}

function onJoined(leagueId: string) {
  buyInSheetOpen.value = false
  ledgerSheetOpen.value = false
  void router.push(`/ligen/${leagueId}`)
}
</script>

<template>
  <div class="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
    <RouterLink to="/" class="mb-8 font-(family-name:--font-display) text-lg font-semibold">
      Prediq<span class="text-(--color-accent)">.</span>
    </RouterLink>

    <!-- Loading -->
    <div v-if="preview.isPending.value" class="text-sm text-(--color-ink-dim)">Lade Liga …</div>

    <!-- Error / unknown code -->
    <div v-else-if="previewErrorCopy" class="w-full max-w-md text-center">
      <div
        class="mx-auto flex size-12 items-center justify-center rounded-full bg-(--color-loss)/10 text-(--color-loss)"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.8"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="size-6"
          aria-hidden="true"
        >
          <path
            d="M12 8v5M12 16h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
          />
        </svg>
      </div>
      <h1 class="mt-4 font-(family-name:--font-display) text-xl font-semibold">
        {{ previewErrorCopy }}
      </h1>
      <div class="mt-6">
        <Btn variant="secondary" to="/ligen">Zu meinen Ligen</Btn>
      </div>
    </div>

    <!-- Preview -->
    <LeaguePreview
      v-else-if="preview.data.value"
      :preview="preview.data.value"
      :is-authenticated="auth.isAuthenticated"
      :joining="join.isPending.value"
      :error="joinError"
      @join="onJoin"
    />

    <BuyInSheet
      v-if="preview.data.value && isPaid"
      :open="buyInSheetOpen"
      :preview="preview.data.value"
      :pool="pool.data.value ?? null"
      @close="buyInSheetOpen = false"
      @joined="onJoined"
    />

    <LedgerJoinSheet
      v-if="preview.data.value && isLedger"
      :open="ledgerSheetOpen"
      :preview="preview.data.value"
      :code="code"
      @close="ledgerSheetOpen = false"
      @joined="onJoined"
    />

    <AuthModal :open="gate.modalOpen.value" @close="gate.cancel" />
  </div>
</template>
