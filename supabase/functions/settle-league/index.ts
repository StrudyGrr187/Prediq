// POST { league_id } — settle a paid league on-chain from the FINAL standings.
//
// SERVER-ONLY. Auth: the `x-settle-secret` header must match SETTLE_SECRET
// (timing-safe compare). The settlement-authority keypair (SETTLEMENT_AUTHORITY_
// SECRET) lives only here — it can decide WHO wins but never HOW MUCH: the
// on-chain program computes payouts from its stored splits. This function only
// hands the winner RANKING (best first) to `settle_league`.
//
// Guards:
//   * idempotent — a league already `settled` is a no-op (returns already:true)
//   * the league must be a paid, on-chain league in status live|settling
//   * "all graded fixtures final" — refuses to settle while any fixture of the
//     bound competition+season is still scheduled/live/postponed
//   * enough ranked members to fill every payout tier
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
} from 'npm:@solana/web3.js@1'
import bs58 from 'npm:bs58@6'
import { corsHeaders, json } from '../_shared/cors.ts'
import { secretMatches } from '../_shared/secret.ts'

const requestSchema = z.object({ league_id: z.string().uuid() })

const DEFAULT_PROGRAM_ID = 'AuyW4yHoXnjGPgfzF9pUSfFHeqoCDnxmN1cFbZNxtvAj'
// Anchor global instruction discriminator for `settle_league`
// = sha256("global:settle_league")[..8]. Regenerate if the ix name changes.
const SETTLE_DISCRIMINATOR = new Uint8Array([6, 184, 50, 177, 242, 79, 74, 141])

// Fixture statuses that mean a match is NOT yet finally graded.
const OPEN_FIXTURE_STATUSES = ['scheduled', 'live', 'postponed']

function admin() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Parse the authority secret: base58 (64-byte) or a JSON `[n,n,…]` array. */
function loadAuthority(): Keypair {
  const raw = Deno.env.get('SETTLEMENT_AUTHORITY_SECRET')
  if (!raw) throw new Error('missing SETTLEMENT_AUTHORITY_SECRET')
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed) as number[]))
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed))
}

function rpcUrl(): string {
  return Deno.env.get('SOLANA_RPC_URL') ?? 'https://api.devnet.solana.com'
}

function programId(): PublicKey {
  return new PublicKey(Deno.env.get('POOL_PROGRAM_ID') ?? DEFAULT_PROGRAM_ID)
}

function memberPda(league: PublicKey, owner: PublicKey, pid: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [new TextEncoder().encode('member'), league.toBuffer(), owner.toBuffer()],
    pid,
  )[0]
}

/** Borsh-encode `settle_league(winners: Vec<Pubkey>)`: disc + u32 len + 32B×n. */
function encodeSettleData(winners: PublicKey[]): Uint8Array {
  const buf = new Uint8Array(8 + 4 + winners.length * 32)
  buf.set(SETTLE_DISCRIMINATOR, 0)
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

  // 1. Load the league + validate it is settle-eligible.
  const { data: league, error: leagueErr } = await db
    .from('leagues')
    .select('id, status, buy_in_lamports, on_chain_address, competition_id, season, payout_splits')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)

  if (league.status === 'settled') return json({ ok: true, already: true })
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

  // 2. Guard: every fixture of the bound competition+season must be final.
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

  // 3. Final ranking → winner wallets (best first), exactly one per payout tier.
  const { data: scores, error: scoresErr } = await db
    .from('scores')
    .select('user_id, rank, points, user:users(wallet_address)')
    .eq('league_id', league_id)
    .order('rank', { ascending: true })
    .limit(splits.length)
  if (scoresErr) return json({ error: 'internal error' }, 500)
  if (!scores || scores.length < splits.length) {
    return json({ error: 'not_enough_ranked', ranked: scores?.length ?? 0 }, 409)
  }

  let authority: Keypair
  let winners: PublicKey[]
  try {
    authority = loadAuthority()
    winners = scores.map((s) => {
      const wallet = (s.user as { wallet_address?: string } | null)?.wallet_address
      if (!wallet) throw new Error('winner without wallet_address')
      return new PublicKey(wallet)
    })
  } catch (e) {
    console.error('settle prep failed', e instanceof Error ? e.message : e)
    return json({ error: 'internal error' }, 500)
  }

  // 4. Mark settling (transient) before broadcasting.
  await db.from('leagues').update({ status: 'settling' }).eq('id', league_id)

  // 5. Build + send the on-chain settle tx.
  try {
    const connection = new Connection(rpcUrl(), 'confirmed')
    const pid = programId()
    const leaguePk = new PublicKey(league.on_chain_address)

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
    const tx = new Transaction().add(ix)
    const sig = await connection.sendTransaction(tx, [authority])
    await connection.confirmTransaction(sig, 'confirmed')

    // 6. DB follows the chain: mark settled + persist the tx.
    const { error: upErr } = await db
      .from('leagues')
      .update({ status: 'settled', settled_tx: sig })
      .eq('id', league_id)
    if (upErr) {
      // Chain is settled but DB write failed — surface it; retry is idempotent.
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
