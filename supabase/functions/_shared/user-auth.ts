// Verify the caller's forwarded JWT and resolve their user id + wallet address.
// Shared by the authenticated escrow functions (cosign-create-league,
// verify-paid-join, league-lifecycle). Returns null when the JWT is missing or
// invalid so callers can respond with a flat 401 (never leaking why).
import { createClient } from 'npm:@supabase/supabase-js@2'

export interface AuthedUser {
  id: string
  walletAddress: string
}

export interface AuthContext {
  user: AuthedUser
  admin: ReturnType<typeof serviceClient>
}

export function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/**
 * Resolve the authenticated user from the Authorization header. The user's
 * wallet address is read from the `users` row (past RLS via service role), the
 * same address the SIWS session was minted for.
 */
export async function resolveUser(authHeader: string | null): Promise<AuthContext | null> {
  if (!authHeader) return null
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
    .select('wallet_address')
    .eq('id', user.id)
    .maybeSingle()
  if (!row?.wallet_address) return null

  return { user: { id: user.id, walletAddress: row.wallet_address }, admin }
}
