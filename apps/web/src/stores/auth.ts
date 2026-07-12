import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bs58 from 'bs58'
import { buildSiwsMessage, DEFAULT_STATEMENT, type SiwsFields } from '@prediq/shared'
import { isSupabaseConfigured, solanaCluster, supabase } from '@/lib/supabase'
import { useWalletStore } from './wallet'

interface AuthUser {
  id: string
  wallet_address: string
  username: string | null
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const signingIn = ref(false)
  const error = ref<string | null>(null)

  const isAuthenticated = computed(() => user.value !== null)

  async function init(): Promise<void> {
    if (!supabase) return
    const { data } = await supabase.auth.getSession()
    const session = data.session
    if (!session) return
    const wallet = session.user.user_metadata?.wallet_address
    if (typeof wallet !== 'string') return
    user.value = { id: session.user.id, wallet_address: wallet, username: null }
    void loadProfile(session.user.id)
  }

  async function loadProfile(id: string): Promise<void> {
    if (!supabase) return
    const { data } = await supabase.from('users').select('username').eq('id', id).maybeSingle()
    if (data && user.value?.id === id) user.value.username = data.username
  }

  /** Full SIWS flow: nonce -> sign -> verify -> Supabase session. */
  async function signInWithWallet(): Promise<void> {
    const wallet = useWalletStore()
    if (!wallet.publicKey) throw new Error('Erst Wallet verbinden')
    if (!supabase) {
      error.value = 'Backend nicht konfiguriert — .env fehlt (siehe README)'
      return
    }

    signingIn.value = true
    error.value = null
    try {
      const address = wallet.publicKey

      const nonceRes = await supabase.functions.invoke<{ nonce: string; issuedAt: string }>(
        'siws-nonce',
        { body: { address } },
      )
      if (nonceRes.error || !nonceRes.data) throw new Error('Nonce-Anfrage fehlgeschlagen')

      const fields: SiwsFields = {
        domain: window.location.host,
        address,
        statement: DEFAULT_STATEMENT,
        uri: window.location.origin,
        nonce: nonceRes.data.nonce,
        issuedAt: nonceRes.data.issuedAt,
        chainId: solanaCluster,
      }

      const signature = await wallet.signMessage(new TextEncoder().encode(buildSiwsMessage(fields)))

      const verifyRes = await supabase.functions.invoke<{
        session: { access_token: string; refresh_token: string }
        user: { id: string; wallet_address: string }
      }>('siws-verify', { body: { fields, signature: bs58.encode(signature) } })
      if (verifyRes.error || !verifyRes.data)
        throw new Error('Signatur-Verifikation fehlgeschlagen')

      const { error: sessionError } = await supabase.auth.setSession(verifyRes.data.session)
      if (sessionError) throw sessionError

      user.value = { ...verifyRes.data.user, username: null }
      void loadProfile(verifyRes.data.user.id)
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Anmeldung fehlgeschlagen'
      throw e
    } finally {
      signingIn.value = false
    }
  }

  async function signOut(): Promise<void> {
    const wallet = useWalletStore()
    user.value = null
    await Promise.all([supabase?.auth.signOut().catch(() => undefined), wallet.disconnect()])
  }

  return {
    user,
    isAuthenticated,
    signingIn,
    error,
    isSupabaseConfigured,
    init,
    signInWithWallet,
    signOut,
  }
})
