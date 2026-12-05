// Verify the caller's forwarded JWT and resolve their account. Returns null when
// the JWT is missing or invalid so callers can respond with a flat 401 (never
// leaking why).
//
//   resolveAccount → any signed-in account (Google, e-mail, wallet)
//   resolveUser    → only accounts WITH a linked wallet (legacy on-chain escrow)
import { createClient } from 'npm:@supabase/supabase-js@2'

export interface AccountUser {
  id: string
  walletAddress: string | null
  frozen: boolean
}

export interface AuthedUser {
  id: string
  walletAddress: string
}

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export type ServiceClient = ReturnType<typeof serviceClient>

export interface AccountContext {
  user: AccountUser
  admin: ServiceClient
}

export interface AuthContext {
  user: AuthedUser
  admin: ServiceClient
}

export async function resolveAccount(authHeader: string | null): Promise<AccountContext | null> {
  if (!authHeader?.startsWith('Bearer ')) return null
  const userClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } },
  )
  const {
    data: { user },
  } = await userClient.auth.getUser()
  if (!user) return null

  const admin = serviceClient()
  const { data: row } = await admin
    .from('users')
    .select('wallet_address, frozen_at')
    .eq('id', user.id)
    .maybeSingle()
  if (!row) return null

  return {
    user: {
      id: user.id,
      walletAddress: row.wallet_address ?? null,
      frozen: row.frozen_at !== null,
    },
    admin,
  }
}

/** Legacy on-chain escrow callers: the session must belong to a wallet account. */
export async function resolveUser(authHeader: string | null): Promise<AuthContext | null> {
  const ctx = await resolveAccount(authHeader)
  if (!ctx?.user.walletAddress) return null
  return { user: { id: ctx.user.id, walletAddress: ctx.user.walletAddress }, admin: ctx.admin }
}
