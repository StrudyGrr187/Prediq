// POST { league_id } — settle a paid league on-chain from the FINAL standings.
//
// SERVER-ONLY. Auth: the `x-settle-secret` header must match SETTLE_SECRET
// (timing-safe compare). The settlement-authority keypair lives only in the
// _shared loader — it decides WHO wins but never HOW MUCH: the on-chain program
// computes payouts from its stored splits. This function only hands the winner
// RANKING (best first) to `settle_league`.
//
// Guards / reconciliation (Phase 3.1):
//   * winner ranking comes from get_settlement_winners — a DETERMINISTIC total
//     order (points desc, wallet_address asc), reproducible across runs.
//   * on-chain state is read BEFORE sending: already Settled → catch DB up, no
//     re-send (no NotLocked loop); already Cancelled → mark DB cancelled.
//   * CANCEL FALLBACK: if the on-chain member_count is below the payout-tier
//     count the league can never be settled — cancel it instead so everyone can
//     reclaim their buy-in.
//   * "all graded fixtures final" — refuses to settle while any fixture of the
//     bound competition+season is still scheduled/live/postponed.
import { Buffer } from 'node:buffer'
import { z } from 'npm:zod@4'
import { PublicKey, Transaction, TransactionInstruction } from 'npm:@solana/web3.js@1'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, json } from '../_shared/cors.ts'
import { secretMatches } from '../_shared/secret.ts'
import {
  connection,
  decodeLeague,
  DISC,
  leaguePda,
  loadAuthority,
  memberPda,
  programId,
} from '../_shared/pool.ts'

const requestSchema = z.object({ league_id: z.string().uuid() })

// Fixture statuses that mean a match is NOT yet finally graded.
const OPEN_FIXTURE_STATUSES = ['scheduled', 'live', 'postponed']

function admin() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Borsh-encode `settle_league(winners: Vec<Pubkey>)`: disc + u32 len + 32B×n. */
function encodeSettleData(winners: PublicKey[]): Uint8Array {
  const buf = new Uint8Array(8 + 4 + winners.length * 32)
  buf.set(DISC.settleLeague, 0)
  new DataView(buf.buffer).setUint32(8, winners.length, true) // little-endian
  winners.forEach((w, i) => buf.set(w.toBytes(), 12 + i * 32))
  return buf
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  if (!(await secretMatches(req.headers.get('x-settle-secret'), Deno.env.get('SETTLE_SECRET')))) {
    return json({ error: 'unauthorized' }, 401)
  }

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id } = parsed.data

  const db = admin()

  // 1. Load the league + validate it is a paid, on-chain league.
  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('id, status, buy_in_lamports, on_chain_address, competition_id, season, payout_splits')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)

  if (league.status === 'settled') return json({ ok: true, already: true })
  if (league.status === 'cancelled') return json({ ok: true, cancelled: true, already: true })
  if (Number(league.buy_in_lamports) <= 0) return json({ error: 'not_paid_league' }, 409)
  if (!league.on_chain_address) return json({ error: 'not_on_chain' }, 409)
  if (!['live', 'settling'].includes(league.status)) {
    return json({ error: 'invalid_state', status: league.status }, 409)
  }
  if (league.competition_id === null || league.season === null) {
    return json({ error: 'league_not_bound' }, 409)
  }

  const splits = league.payout_splits as number[]
  if (!Array.isArray(splits) || splits.length === 0) {
    return json({ error: 'invalid_splits' }, 409)
  }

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

  // 2. Read on-chain state (source of truth) for reconciliation + member count.
  let chain
  try {
    const acc = await conn.getAccountInfo(leaguePk)
    if (!acc) return json({ error: 'not_on_chain' }, 409)
    chain = decodeLeague(new Uint8Array(acc.data))
  } catch (e) {
    console.error('league read failed', league_id, e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }

  // Already settled on-chain (a prior tx confirmed, DB write lost) → catch DB up.
  if (chain.state === 'settled') {
    await db.from('leagues').update({ status: 'settled' }).eq('id', league_id)
    return json({ ok: true, already: true })
  }
  if (chain.state === 'cancelled') {
    await db.from('leagues').update({ status: 'cancelled' }).eq('id', league_id)
    return json({ ok: true, cancelled: true, already: true })
  }

  // 3. CANCEL FALLBACK: not enough members to fill the payout tiers → the league
  //    can never settle. Cancel it (works from Open|Locked) so buy-ins are refundable.
  if (chain.memberCount < splits.length) {
    try {
      const ix = new TransactionInstruction({
        programId: pid,
        keys: [
          { pubkey: leaguePk, isSigner: false, isWritable: true },
          { pubkey: authority.publicKey, isSigner: true, isWritable: false },
        ],
        data: Buffer.from(DISC.cancelLeague),
      })
      const sig = await conn.sendTransaction(new Transaction().add(ix), [authority])
      await conn.confirmTransaction(sig, 'confirmed')
      await db
        .from('leagues')
        .update({ status: 'cancelled', cancelled_tx: sig })
        .eq('id', league_id)
      return json({ ok: true, cancelled: true, reason: 'not_enough_members', cancelled_tx: sig })
    } catch (e) {
      console.error('cancel fallback failed', league_id, e instanceof Error ? e.message : 'unknown')
      return json({ error: 'cancel_failed' }, 502)
    }
  }

  // settle_league requires the league be Locked on-chain (creator "started" it).
  if (chain.state !== 'locked') {
    return json({ error: 'not_locked', chain: chain.state }, 409)
  }

  // 4. Guard: every fixture of the bound competition+season must be final.
  const { count: openCount, error: fixErr } = await db
    .from('fixtures')
    .select('external_id', { count: 'exact', head: true })
    .eq('competition_id', league.competition_id)
    .eq('season', String(league.season))
    .in('status', OPEN_FIXTURE_STATUSES)
  if (fixErr) return json({ error: 'internal error' }, 500)
  if ((openCount ?? 0) > 0) {
    return json({ error: 'season_not_final', open_fixtures: openCount }, 409)
  }

  // 5. DETERMINISTIC winner ranking (points desc, wallet_address asc), one per tier.
  const { data: winnerRows, error: rankErr } = await db.rpc('get_settlement_winners', {
    p_league_id: league_id,
    p_limit: splits.length,
  })
  if (rankErr) {
    console.error('ranking failed', league_id, rankErr.message)
    return json({ error: 'internal error' }, 500)
  }
  if (!winnerRows || winnerRows.length < splits.length) {
    return json({ error: 'not_enough_ranked', ranked: winnerRows?.length ?? 0 }, 409)
  }

  let winners: PublicKey[]
  try {
    winners = (winnerRows as { wallet_address: string }[]).map(
      (r) => new PublicKey(r.wallet_address),
    )
  } catch (e) {
    console.error('winner wallet parse failed', league_id, e instanceof Error ? e.message : e)
    return json({ error: 'internal error' }, 500)
  }

  // 6. Mark settling (transient) before broadcasting.
  await db.from('leagues').update({ status: 'settling' }).eq('id', league_id)

  // 7. Build + send the on-chain settle tx.
  try {
    const keys = [
      { pubkey: leaguePk, isSigner: false, isWritable: true },
      { pubkey: authority.publicKey, isSigner: true, isWritable: false },
      // remaining_accounts: winner Member PDAs, in ranking order, writable.
      ...winners.map((w) => ({
        pubkey: memberPda(leaguePk, w, pid),
        isSigner: false,
        isWritable: true,
      })),
    ]
    const ix = new TransactionInstruction({
      programId: pid,
      keys,
      data: Buffer.from(encodeSettleData(winners)),
    })
    const sig = await conn.sendTransaction(new Transaction().add(ix), [authority])
    await conn.confirmTransaction(sig, 'confirmed')

    // 8. DB follows the chain: mark settled + persist the tx.
    const { error: upErr } = await db
      .from('leagues')
      .update({ status: 'settled', settled_tx: sig })
      .eq('id', league_id)
    if (upErr) {
      console.error('settled on-chain but DB update failed', league_id, upErr.message)
      return json({ ok: true, settled_tx: sig, warning: 'db_update_failed' })
    }

    return json({ ok: true, settled_tx: sig, winners: winners.map((w) => w.toBase58()) })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'unknown'
    console.error('settle tx failed', league_id, message)
    // Leave status as 'settling' so a retry can re-attempt; on-chain state is the
    // source of truth and settle_league is guarded (Locked-only) against replays.
    return json({ error: 'settle_failed', detail: message }, 502)
  }
})
