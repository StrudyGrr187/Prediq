import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** False in a fresh checkout without .env — the UI degrades gracefully. */
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url as string, anonKey as string, {
      // PKCE: OAuth + magic-link callbacks carry a one-time code, never tokens in the URL.
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
    })
  : null

export const solanaCluster: 'solana:devnet' | 'solana:mainnet' =
  import.meta.env.VITE_SOLANA_CLUSTER === 'mainnet' ? 'solana:mainnet' : 'solana:devnet'

const authSettingsSchema = z.object({
  external: z.record(z.string(), z.boolean()).optional(),
})

/**
 * Which OAuth providers the auth server actually has switched on. A disabled
 * provider would otherwise bounce the user to a raw JSON error page.
 * `null` = unknown (network/server hiccup) — the caller may ask again later.
 */
export async function fetchEnabledOAuthProviders(): Promise<Set<string> | null> {
  if (!isSupabaseConfigured) return new Set()
  try {
    const res = await fetch(`${url as string}/auth/v1/settings`, {
      headers: { apikey: anonKey as string },
    })
    if (!res.ok) return null
    const parsed = authSettingsSchema.safeParse(await res.json())
    if (!parsed.success) return null
    const external = parsed.data.external ?? {}
    return new Set(
      Object.entries(external)
        .filter(([, on]) => on)
        .map(([name]) => name),
    )
  } catch {
    return null
  }
}
