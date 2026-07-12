import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

/** False in a fresh checkout without .env — the UI degrades gracefully. */
export const isSupabaseConfigured = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null

export const solanaCluster: 'solana:devnet' | 'solana:mainnet' =
  import.meta.env.VITE_SOLANA_CLUSTER === 'mainnet' ? 'solana:mainnet' : 'solana:devnet'
