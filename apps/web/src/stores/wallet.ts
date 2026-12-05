import { computed, markRaw, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { PhantomWalletAdapter } from '@solana/wallet-adapter-phantom'
import { SolflareWalletAdapter } from '@solana/wallet-adapter-solflare'
import { WalletReadyState, type Adapter } from '@solana/wallet-adapter-base'
import type { Connection, Transaction, TransactionSignature } from '@solana/web3.js'

export interface WalletOption {
  name: string
  icon: string
  installed: boolean
}

/**
 * Slim wrapper around the official @solana/wallet-adapter adapters.
 * Phantom + Solflare explicitly; Backpack follows via Wallet Standard
 * discovery in a later phase (see DECISIONS.md).
 */
export const useWalletStore = defineStore('wallet', () => {
  const adapters = markRaw<Adapter[]>([new PhantomWalletAdapter(), new SolflareWalletAdapter()])

  const active = shallowRef<Adapter | null>(null)
  const publicKey = ref<string | null>(null)
  const connecting = ref(false)
  const error = ref<string | null>(null)
  const readyStateBump = ref(0)

  for (const adapter of adapters) {
    adapter.on('readyStateChange', () => {
      readyStateBump.value++
    })
  }

  const wallets = computed<WalletOption[]>(() => {
    void readyStateBump.value
    return adapters.map((a) => ({
      name: a.name,
      icon: a.icon,
      installed:
        a.readyState === WalletReadyState.Installed || a.readyState === WalletReadyState.Loadable,
    }))
  })

  const connected = computed(() => publicKey.value !== null)

  // Listeners are registered once per adapter (API-05: re-binding on every
  // connect stacked duplicate handlers).
  const bound = new WeakSet<Adapter>()

  function bind(adapter: Adapter) {
    if (bound.has(adapter)) return
    bound.add(adapter)
    adapter.on('connect', (key) => {
      publicKey.value = key.toBase58()
    })
    adapter.on('disconnect', () => {
      if (active.value === adapter) {
        publicKey.value = null
        active.value = null
      }
    })
    adapter.on('error', (e) => {
      error.value = e.message
    })
  }

  async function connect(name: string): Promise<void> {
    const adapter = adapters.find((a) => a.name === name)
    if (!adapter) throw new Error(`Unbekannte Wallet: ${name}`)
    if (active.value && active.value !== adapter) await disconnect()

    connecting.value = true
    error.value = null
    try {
      bind(adapter)
      await adapter.connect()
      active.value = adapter
      publicKey.value = adapter.publicKey?.toBase58() ?? null
    } finally {
      connecting.value = false
    }
  }

  async function disconnect(): Promise<void> {
    const adapter = active.value
    active.value = null
    publicKey.value = null
    if (adapter) await adapter.disconnect().catch(() => undefined)
  }

  async function signMessage(message: Uint8Array): Promise<Uint8Array> {
    const adapter = active.value
    if (!adapter || !publicKey.value) throw new Error('Keine Wallet verbunden')
    if (!('signMessage' in adapter) || typeof adapter.signMessage !== 'function') {
      throw new Error('Diese Wallet unterstützt keine Nachrichten-Signaturen')
    }
    return (adapter.signMessage as (m: Uint8Array) => Promise<Uint8Array>)(message)
  }

  /**
   * Sign + send a transaction through the connected wallet. The adapter fills in
   * the fee payer and (if unset) a recent blockhash and prompts the user. Used
   * for the on-chain buy-in and prize/refund claims (Phase 3 escrow).
   */
  async function sendTransaction(
    transaction: Transaction,
    connection: Connection,
  ): Promise<TransactionSignature> {
    const adapter = active.value
    if (!adapter || !publicKey.value) throw new Error('Keine Wallet verbunden')
    if (!('sendTransaction' in adapter) || typeof adapter.sendTransaction !== 'function') {
      throw new Error('Diese Wallet kann keine Transaktionen senden')
    }
    return adapter.sendTransaction(transaction, connection)
  }

  /**
   * Sign a transaction WITHOUT sending — preserves any existing signatures (e.g.
   * the settlement-authority's partial signature on a co-signed create tx). The
   * caller broadcasts the fully signed tx itself via `sendRawTransaction`.
   */
  async function signTransaction(transaction: Transaction): Promise<Transaction> {
    const adapter = active.value
    if (!adapter || !publicKey.value) throw new Error('Keine Wallet verbunden')
    if (!('signTransaction' in adapter) || typeof adapter.signTransaction !== 'function') {
      throw new Error('Diese Wallet kann diese Transaktion nicht signieren')
    }
    return (adapter.signTransaction as (t: Transaction) => Promise<Transaction>)(transaction)
  }

  return {
    wallets,
    publicKey,
    connected,
    connecting,
    error,
    connect,
    disconnect,
    signMessage,
    sendTransaction,
    signTransaction,
  }
})
