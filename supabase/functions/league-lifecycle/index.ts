// POST { league_id, action: 'lock' | 'cancel' } — authority-only lifecycle.
// AUTHENTICATED (creator-triggered), authority-SIGNED.
//
// lock_league / cancel_league are authority-only on-chain, so there is no double
// signature: the creator proves ownership via their JWT here, and this function —
// the sole authority-key holder — builds, signs and sends the tx, then mirrors
// the transition into the DB (update_paid_league_state, under the creator's JWT).
//
// Reconciliation (learnings): the ON-CHAIN state is read BEFORE sending. If the
// league is already in the target state on-chain (a prior tx confirmed but the
// DB write was lost), the tx is skipped and only the DB is caught up — no
// re-send loop. The chain is the source of truth; the DB status only trails it.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { Transaction, TransactionInstruction } from 'npm:@solana/web3.js@1'
import { corsHeaders, json } from '../_shared/cors.ts'
import { resolveUser } from '../_shared/user-auth.ts'
import {
  connection,
  decodeLeague,
  DISC,
  leaguePda,
  loadAuthority,
  programId,
} from '../_shared/pool.ts'

const requestSchema = z.object({
  league_id: z.string().uuid(),
  action: z.enum(['lock', 'cancel']),
})

// update_paid_league_state validates a tx-format string even for lock (which
// records none) — this inert all-'1' base58 string satisfies the regex for the
// catch-up path where no real tx exists.
const PLACEHOLDER_TX = '1'.repeat(64)

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  const ctx = await resolveUser(authHeader)
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id, action } = parsed.data

  // 1. Creator-owned, paid, on-chain league.
  const { data: league, error: leagueErr } = await ctx.admin
    .from('leagues')
    .select('id, creator_id, status, buy_in_lamports, on_chain_address, cancelled_tx')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)
  if (league.creator_id !== ctx.user.id) return json({ error: 'not_creator' }, 403)
  if (Number(league.buy_in_lamports) <= 0) return json({ error: 'not_paid_league' }, 409)
  if (!league.on_chain_address) return json({ error: 'not_on_chain' }, 409)

  let authority
  try {
    authority = loadAuthority()
  } catch (e) {
    console.error('authority load failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }

  const conn = connection()
  const pid = programId()
  const leaguePk = leaguePda(league.id, pid)

  // 2. Read the real on-chain state — the authority for what's allowed next.
  let onChainState: 'open' | 'locked' | 'settled' | 'cancelled'
  try {
    const acc = await conn.getAccountInfo(leaguePk)
    if (!acc) return json({ error: 'not_on_chain' }, 409)
    onChainState = decodeLeague(new Uint8Array(acc.data)).state
  } catch (e) {
    console.error('league read failed', league_id, e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }

  const targetChain = action === 'lock' ? 'locked' : 'cancelled'
  const targetDb = action === 'lock' ? 'live' : 'cancelled'

  // lock: Open→Locked only. cancel: Open|Locked→Cancelled only.
  const sourceOk =
    action === 'lock'
      ? onChainState === 'open'
      : onChainState === 'open' || onChainState === 'locked'

  const userClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader! } }, auth: { persistSession: false } },
  )

  async function catchUpDb(tx: string): Promise<{ ok: boolean; code?: string }> {
    if (league!.status === targetDb) return { ok: true }
    const { error } = await userClient.rpc('update_paid_league_state', {
      p_league_id: league_id,
      p_status: targetDb,
      p_tx: tx,
    })
    if (error && error.message !== 'invalid_state') return { ok: false, code: error.message }
    return { ok: true }
  }

  // 3a. Already at the target on-chain → only catch the DB up (no re-send loop).
  if (onChainState === targetChain) {
    const res = await catchUpDb(league.cancelled_tx ?? PLACEHOLDER_TX)
    if (!res.ok) return json({ error: res.code || 'db_update_failed' }, 409)
    return json({ ok: true, already: true, chain: onChainState })
  }

  // 3b. Can't reach the target from the current chain state (settled, etc.).
  if (!sourceOk) return json({ error: 'invalid_state', chain: onChainState }, 409)

  // 4. Send the authority-signed lifecycle tx.
  let sig: string
  try {
    const disc = action === 'lock' ? DISC.lockLeague : DISC.cancelLeague
    const ix = new TransactionInstruction({
      programId: pid,
      keys: [
        { pubkey: leaguePk, isSigner: false, isWritable: true },
        { pubkey: authority.publicKey, isSigner: true, isWritable: false },
      ],
      data: Buffer.from(disc),
    })
    const tx = new Transaction().add(ix)
    sig = await conn.sendTransaction(tx, [authority])
    await conn.confirmTransaction(sig, 'confirmed')
  } catch (e) {
    console.error(`${action} tx failed`, league_id, e instanceof Error ? e.message : 'unknown')
    return json({ error: `${action}_failed` }, 502)
  }

  // 5. DB follows the chain (creator JWT → update_paid_league_state guards apply).
  const { error: dbErr } = await userClient.rpc('update_paid_league_state', {
    p_league_id: league_id,
    p_status: targetDb,
    p_tx: sig,
  })
  if (dbErr) {
    console.error('lifecycle DB update failed', league_id, dbErr.message)
    return json({ ok: true, tx: sig, warning: 'db_update_failed' })
  }

  return json({ ok: true, tx: sig, chain: targetChain })
})
