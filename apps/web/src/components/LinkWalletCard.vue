<script setup lang="ts">
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useWalletStore } from '@/stores/wallet'
import Btn from './Btn.vue'

/**
 * Optional wallet link for Google/e-mail accounts. One signature, no
 * transaction. A wallet can belong to one account only.
 */
const auth = useAuthStore()
const wallet = useWalletStore()

const choosing = ref(false)
const busy = ref(false)
const message = ref<string | null>(null)

const COPY: Record<string, string> = {
  wallet_taken: 'Diese Wallet gehört schon zu einem anderen Konto.',
  already_linked: 'Mit deinem Konto ist schon eine Wallet verknüpft.',
  invalid_address: 'Diese Wallet-Adresse ist ungültig.',
}

async function link(name: string) {
  busy.value = true
  message.value = null
  try {
    await wallet.connect(name)
    await auth.linkWallet()
    choosing.value = false
  } catch (e) {
    const code = e instanceof Error ? e.message : ''
    message.value = COPY[code] ?? 'Verknüpfen hat nicht geklappt. Nochmal versuchen?'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="glass rounded-(--radius-card) p-5 md:p-6" aria-labelledby="link-wallet-title">
    <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 id="link-wallet-title" class="font-semibold">Wallet verknüpfen</h2>
        <p class="mt-1 text-sm text-(--color-ink-dim)">
          Optional. Damit meldest du dich auch per Wallet an und kannst direkt an sie auszahlen.
        </p>
      </div>
      <Btn v-if="!choosing" variant="secondary" size="sm" @click="choosing = true">
        Wallet wählen
      </Btn>
    </div>

    <div v-if="choosing" class="mt-4 flex flex-col gap-2 sm:flex-row">
      <button
        v-for="w in wallet.wallets"
        :key="w.name"
        type="button"
        class="glass flex flex-1 items-center gap-3 rounded-(--radius-control) px-4 py-2.5 text-sm font-medium hover:border-(--color-accent)/40 disabled:opacity-50"
        :disabled="busy"
        @click="link(w.name)"
      >
        <img :src="w.icon" alt="" class="size-5 rounded" />
        {{ w.name }}
        <span v-if="!w.installed" class="ml-auto text-xs text-(--color-ink-faint)">
          Nicht installiert
        </span>
      </button>
    </div>
    <p v-if="message" class="mt-3 text-sm text-(--color-loss)" role="alert">{{ message }}</p>
  </section>
</template>
