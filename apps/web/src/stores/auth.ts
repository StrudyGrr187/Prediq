import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import bs58 from 'bs58'
import {
  buildSiwsMessage,
  DEFAULT_STATEMENT,
  myProfileSchema,
  type MyProfile,
  type SiwsFields,
} from '@prediq/shared'
import {
  fetchEnabledOAuthProviders,
  isSupabaseConfigured,
  solanaCluster,
  supabase,
} from '@/lib/supabase'
import { queryClient } from '@/lib/queryClient'
import { useWalletStore } from './wallet'

/**
 * One account, three ways in (docs/HYBRID-WALLET.md §1): Google, e-mail link or
 * wallet signature. The profile (get_my_profile) is the source of truth — the
 * wallet is optional and can be linked later from the profile page.
 */
export type AuthUser = MyProfile

const LINK_STATEMENT = 'Wallet mit deinem Prediq-Konto verknüpfen.'
const NEXT_KEY = 'prediq.auth.next'

export const useAuthStore = defineStore('auth', () => {
  const user = ref<AuthUser | null>(null)
  const ready = ref(false)
  const signingIn = ref(false)
  const error = ref<string | null>(null)
  /** Only offer Google when the auth server has the provider switched on. */
  const googleEnabled = ref(false)
  /** Set once the auth server answered; a failed lookup is retried on the next ask. */
  let providersKnown = false
  let providersInFlight: Promise<void> | null = null

  /** Ask the auth server which OAuth providers are on (no-op once known). */
  function loadOAuthProviders(): Promise<void> {
    if (providersKnown) return Promise.resolve()
    providersInFlight ??= fetchEnabledOAuthProviders()
      .then((providers) => {
        if (!providers) return
        providersKnown = true
        googleEnabled.value = providers.has('google')
      })
      .finally(() => {
        providersInFlight = null
      })
    return providersInFlight
  }

  const isAuthenticated = computed(() => user.value !== null)
  const isAdmin = computed(() => user.value?.is_admin === true)
  const hasWallet = computed(() => !!user.value?.wallet_address)

  let initPromise: Promise<void> | null = null

  async function loadProfile(): Promise<void> {
    if (!supabase) return
    const { data, error: rpcError } = await supabase.rpc('get_my_profile')
    if (rpcError || !data) {
      user.value = null
      return
    }
    const parsed = myProfileSchema.safeParse(data)
    user.value = parsed.success ? parsed.data : null
  }

  /** Restores the session and follows sign-in/out events (OAuth, magic link). */
  function init(): Promise<void> {
    if (initPromise) return initPromise
    initPromise = (async () => {
      if (!supabase) {
        ready.value = true
        return
      }
      void loadOAuthProviders()
      // undefined until the first auth event tells us who restored (if anyone).
      let sessionUid: string | null | undefined
      supabase.auth.onAuthStateChange((event, session) => {
        // Query keys carry no user id. When the session's identity changes
        // (sign-out, another account signs in in this tab) drop every cached
        // answer so nobody sees the previous account's leagues, balance or stats.
        // Keyed to the session, not the profile: signOut() clears the profile
        // first, while the old token is still live, and a reset then would
        // refetch with it. Deferred like loadProfile — refetches call supabase-js.
        const uid = session?.user.id ?? null
        if (sessionUid !== undefined && uid !== sessionUid) {
          setTimeout(() => void queryClient.resetQueries(), 0)
        }
        sessionUid = uid
        if (event === 'SIGNED_OUT' || !session) {
          user.value = null
          return
        }
        if (event === 'SIGNED_IN' || event === 'USER_UPDATED') {
          // Defer: supabase-js forbids awaiting its own calls inside the callback.
          setTimeout(() => void loadProfile(), 0)
        }
      })
      const { data } = await supabase.auth.getSession()
      if (data.session) await loadProfile()
      ready.value = true
    })()
    return initPromise
  }

  function redirectUrl(next?: string): string {
    if (next) sessionStorage.setItem(NEXT_KEY, next)
    return `${window.location.origin}/auth/callback`
  }

  /** Where to go after an OAuth / magic-link round trip. */
  function takeNext(): string {
    const next = sessionStorage.getItem(NEXT_KEY)
    sessionStorage.removeItem(NEXT_KEY)
    // In-app paths only: "/x" yes; "//host", "/\host" (browsers read "\" as "/")
    // and anything with control characters no.
    return next && /^\/(?![/\\])[^\s\\]*$/.test(next) ? next : '/'
  }

  async function signInWithGoogle(next?: string): Promise<void> {
    if (!supabase) throw new Error('Backend nicht konfiguriert')
    error.value = null
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: redirectUrl(next) },
    })
    if (oauthError) {
      error.value = 'Google-Anmeldung ist gerade nicht verfügbar.'
      throw oauthError
    }
  }

  async function signInWithEmail(email: string, next?: string): Promise<void> {
    if (!supabase) throw new Error('Backend nicht konfiguriert')
    error.value = null
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectUrl(next), shouldCreateUser: true },
    })
    if (otpError) {
      error.value = 'Der Link konnte nicht gesendet werden. Versuch es gleich noch einmal.'
      throw otpError
    }
  }

  async function siwsFields(address: string, purpose: 'login' | 'link'): Promise<SiwsFields> {
    if (!supabase) throw new Error('Backend nicht konfiguriert')
    const nonceRes = await supabase.functions.invoke<{ nonce: string; issuedAt: string }>(
      'siws-nonce',
      { body: { address, purpose } },
    )
    if (nonceRes.error || !nonceRes.data) throw new Error('Anfrage fehlgeschlagen')
    return {
      domain: window.location.host,
      address,
      statement: purpose === 'link' ? LINK_STATEMENT : DEFAULT_STATEMENT,
      uri: window.location.origin,
      nonce: nonceRes.data.nonce,
      issuedAt: nonceRes.data.issuedAt,
      chainId: solanaCluster,
    }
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
      const fields = await siwsFields(wallet.publicKey, 'login')
      const signature = await wallet.signMessage(new TextEncoder().encode(buildSiwsMessage(fields)))
      const verifyRes = await supabase.functions.invoke<{
        session: { access_token: string; refresh_token: string }
      }>('siws-verify', { body: { fields, signature: bs58.encode(signature) } })
      if (verifyRes.error || !verifyRes.data) throw new Error('Anmeldung mit Wallet fehlgeschlagen')

      const { error: sessionError } = await supabase.auth.setSession(verifyRes.data.session)
      if (sessionError) throw sessionError
      await loadProfile()
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Anmeldung fehlgeschlagen'
      throw e
    } finally {
      signingIn.value = false
    }
  }

  /** Attaches the connected wallet to the signed-in account (once, signature-proven). */
  async function linkWallet(): Promise<void> {
    const wallet = useWalletStore()
    if (!supabase || !user.value) throw new Error('Bitte zuerst anmelden')
    if (!wallet.publicKey) throw new Error('Erst Wallet verbinden')
    const fields = await siwsFields(wallet.publicKey, 'link')
    const signature = await wallet.signMessage(new TextEncoder().encode(buildSiwsMessage(fields)))
    const res = await supabase.functions.invoke<{ wallet_address: string }>('link-wallet', {
      body: { fields, signature: bs58.encode(signature) },
    })
    if (res.error || !res.data) {
      let code = 'link_failed'
      const context = res.error && 'context' in res.error ? res.error.context : null
      if (context instanceof Response) {
        const body = (await context
          .clone()
          .json()
          .catch(() => null)) as { error?: string } | null
        if (body?.error) code = body.error
      }
      throw new Error(code)
    }
    await loadProfile()
  }

  async function signOut(): Promise<void> {
    const wallet = useWalletStore()
    user.value = null
    await Promise.all([supabase?.auth.signOut().catch(() => undefined), wallet.disconnect()])
  }

  return {
    user,
    ready,
    isAuthenticated,
    isAdmin,
    hasWallet,
    signingIn,
    error,
    googleEnabled,
    loadOAuthProviders,
    isSupabaseConfigured,
    init,
    loadProfile,
    takeNext,
    signInWithGoogle,
    signInWithEmail,
    signInWithWallet,
    linkWallet,
    signOut,
  }
})
