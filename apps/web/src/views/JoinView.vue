<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { LeagueError } from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'
import { useAuthGate } from '@/composables/useAuthGate'
import { useLeaguePreview, useJoinLeague } from '@/composables/useLeagues'
import { usePoolInfo } from '@/composables/usePool'
import LeaguePreview from '@/components/leagues/LeaguePreview.vue'
import BuyInSheet from '@/components/leagues/BuyInSheet.vue'
import WalletModal from '@/components/WalletModal.vue'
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

/** Paid leagues take the on-chain buy-in flow (BuyInSheet); free ones don't. */
const isPaid = computed(() => (preview.data.value?.buy_in_lamports ?? 0) > 0)
const previewId = computed(() => preview.data.value?.id ?? '')
const pool = usePoolInfo(previewId, {
  enabled: () => isPaid.value && !!preview.data.value?.on_chain_address,
})

const previewErrorCopy = computed(() => {
  const err = preview.error.value
  if (!err) return null
  return err instanceof LeagueError ? err.message : 'Konnte die Liga nicht laden.'
})

function onJoin() {
  joinError.value = null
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

    <WalletModal :open="gate.modalOpen.value" @close="gate.cancel" />
  </div>
</template>
