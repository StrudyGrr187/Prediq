// POST { league_id, tx_signature } — verify a buy-in ON-CHAIN, then record the
// DB membership. AUTHENTICATED.
//
// The hard gate is the on-chain Member PDA, NOT tx parsing (learnings: format
// validation alone is security theatre — a fake DB member without a real Member
// PDA breaks settlement for the whole league). This function reads the canonical
// Member PDA for [league(id), caller-wallet] and asserts it exists, is owned by
// the caller and carries exactly the league's buy-in. Only then does it call
// confirm_paid_join with the caller's own JWT (auth.uid() intact), so the RPC's
// FOR-UPDATE member-limit guard + format regex remain a cheap second fence.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { PublicKey } from 'npm:@solana/web3.js@1'
import { corsHeaders, json } from '../_shared/cors.ts'
import { resolveUser } from '../_shared/user-auth.ts'
import { connection, decodeMember, leaguePda, memberPda } from '../_shared/pool.ts'

const requestSchema = z.object({
  league_id: z.string().uuid(),
  tx_signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
})

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  const ctx = await resolveUser(authHeader)
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id, tx_signature } = parsed.data

  // 1. The league must be a paid, on-chain, open league.
  const { data: league, error: leagueErr } = await ctx.admin
    .from('leagues')
    .select('id, status, buy_in_lamports, on_chain_address')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)
  if (Number(league.buy_in_lamports) <= 0) return json({ error: 'not_paid_league' }, 409)
  if (!league.on_chain_address) return json({ error: 'not_on_chain' }, 409)
  if (league.status !== 'open') return json({ error: 'not_open', status: league.status }, 409)

  // 2. Read the caller's canonical Member PDA (derived from the league id + their
  //    wallet — never from the client-supplied signature or address). Returns a
  //    Response on any failure so we never reach the DB write without on-chain proof.
  const gate = await (async (): Promise<Response | null> => {
    try {
      const walletPk = new PublicKey(ctx.user.walletAddress)
      const leaguePk = leaguePda(league.id)
      const memberAddr = memberPda(leaguePk, walletPk)
      const acc = await connection().getAccountInfo(memberAddr)
      if (!acc) return json({ error: 'member_not_found' }, 409)
      const decoded = decodeMember(new Uint8Array(acc.data))
      // Assert: right league, right owner, exact buy-in escrowed.
      if (!decoded.league.equals(leaguePk)) return json({ error: 'member_league_mismatch' }, 409)
      if (!decoded.owner.equals(walletPk)) return json({ error: 'member_owner_mismatch' }, 409)
      if (decoded.buyInPaid !== BigInt(league.buy_in_lamports)) {
        return json({ error: 'buy_in_mismatch' }, 409)
      }
      return null
    } catch (e) {
      console.error(
        'member verification failed',
        league_id,
        e instanceof Error ? e.message : 'unknown',
      )
      return json({ error: 'internal error' }, 500)
    }
  })()
  if (gate) return gate

  // 3. On-chain proof holds — record the membership under the caller's own JWT so
  //    confirm_paid_join sees auth.uid() and keeps its member-limit / idempotency guards.
  const userClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader! } }, auth: { persistSession: false } },
  )
  const { error: rpcErr } = await userClient.rpc('confirm_paid_join', {
    p_league_id: league_id,
    p_tx_signature: tx_signature,
  })
  if (rpcErr) {
    // The RPC's own machine codes (already_member handled as no-op, league_full, …).
    return json({ error: rpcErr.message || 'confirm_failed' }, 409)
  }

  return json({ ok: true })
})
