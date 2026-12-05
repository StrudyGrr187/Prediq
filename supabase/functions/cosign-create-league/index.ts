// POST { league_id, tx } — co-sign a paid league's on-chain create transaction.
//
// AUTHENTICATED. The settlement-authority MUST co-sign `create_league` — that is
// what ties an on-chain league to the platform. This function is the ONLY holder
// of the authority key. It VERIFIES BEFORE IT SIGNS: the transaction must carry
// exactly one create_league instruction to the right program, whose args match
// the caller's own DB draft league byte for byte, with the creator as fee payer
// and our authority as the co-signer account. Only then does it add the
// authority's partial signature and return the tx. It NEVER blind-signs, never
// logs the key, and never signs a tx it did not fully understand.
//
// The authority decides WHO the platform recognises, never HOW MUCH — the buy-in
// / splits / max_members are pinned to the DB row and the on-chain program
// computes payouts itself. A forged-authority league is simply one we never
// settle; a mis-args tx is rejected here.
import { z } from 'npm:zod@4'
import { PublicKey, Transaction } from 'npm:@solana/web3.js@1'
import { corsHeaders, json } from '../_shared/cors.ts'
import { resolveUser } from '../_shared/user-auth.ts'
import { DISC, leaguePda, leagueIdToSeed, loadAuthority, programId } from '../_shared/pool.ts'

const requestSchema = z.object({
  league_id: z.string().uuid(),
  tx: z.string().min(1).max(4000),
})

/** Decode the Borsh CreateLeagueArgs that follow the 8-byte ix discriminator. */
function decodeCreateArgs(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let o = 8
  const leagueId = data.subarray(o, o + 16)
  o += 16
  const buyIn = view.getBigUint64(o, true)
  o += 8
  const splitsLen = view.getUint32(o, true)
  o += 4
  const payoutSplits: number[] = []
  for (let i = 0; i < splitsLen; i++) {
    payoutSplits.push(view.getUint16(o, true))
    o += 2
  }
  const joinDeadline = view.getBigInt64(o, true)
  o += 8
  const maxMembers = view.getUint32(o, true)
  return { leagueId, buyIn, payoutSplits, joinDeadline, maxMembers }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const ctx = await resolveUser(req.headers.get('Authorization'))
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id, tx: txB64 } = parsed.data

  // 1. Load the caller's own paid DRAFT league.
  const { data: league, error: leagueErr } = await ctx.admin
    .from('leagues')
    .select(
      'id, creator_id, status, buy_in_lamports, payout_splits, max_members, join_deadline, on_chain_address',
    )
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)
  if (league.creator_id !== ctx.user.id) return json({ error: 'not_creator' }, 403)
  if (Number(league.buy_in_lamports) <= 0) return json({ error: 'not_paid_league' }, 409)
  if (league.status !== 'draft' || league.on_chain_address) {
    return json({ error: 'invalid_state', status: league.status }, 409)
  }
  if (!league.join_deadline) return json({ error: 'no_deadline' }, 409)

  // 2. Deserialize the client tx.
  let transaction: Transaction
  try {
    transaction = Transaction.from(decodeBase64(txB64))
  } catch {
    return json({ error: 'undecodable_tx' }, 400)
  }

  const pid = programId()
  const authority = (() => {
    try {
      return loadAuthority()
    } catch (e) {
      console.error('authority load failed', e instanceof Error ? e.message : 'unknown')
      return null
    }
  })()
  if (!authority) return json({ error: 'internal error' }, 500)

  // 3. Verify the transaction shape + every money-relevant field.
  const ixs = transaction.instructions
  if (ixs.length !== 1) return json({ error: 'unexpected_ix_count' }, 400)
  const ix = ixs[0]!
  if (!ix.programId.equals(pid)) return json({ error: 'wrong_program' }, 400)
  if (
    ix.data.length < 8 ||
    !bytesEqual(new Uint8Array(ix.data.subarray(0, 8)), DISC.createLeague)
  ) {
    return json({ error: 'wrong_instruction' }, 400)
  }

  let args
  try {
    args = decodeCreateArgs(new Uint8Array(ix.data))
  } catch {
    return json({ error: 'undecodable_args' }, 400)
  }

  const expectedLeagueId = leagueIdToSeed(league.id)
  const expectedSplits = league.payout_splits as number[]
  const expectedDeadline = BigInt(Math.floor(Date.parse(league.join_deadline) / 1000))

  if (!bytesEqual(args.leagueId, expectedLeagueId))
    return json({ error: 'league_id_mismatch' }, 400)
  if (args.buyIn !== BigInt(league.buy_in_lamports)) return json({ error: 'buy_in_mismatch' }, 400)
  if (args.maxMembers !== league.max_members) return json({ error: 'max_members_mismatch' }, 400)
  if (args.joinDeadline !== expectedDeadline) return json({ error: 'deadline_mismatch' }, 400)
  if (
    args.payoutSplits.length !== expectedSplits.length ||
    args.payoutSplits.some((v, i) => v !== expectedSplits[i])
  ) {
    return json({ error: 'splits_mismatch' }, 400)
  }

  // 4. Verify the account slots: fee payer + creator == the JWT user's wallet,
  //    the co-signer slot == our authority, the league PDA == the deterministic id.
  const creatorPk = new PublicKey(ctx.user.walletAddress)
  const expectedLeaguePk = leaguePda(league.id, pid)
  const keys = ix.keys
  // Accounts order (CreateLeague): league, vault, mint, creator, settlement_authority, …
  if (!keys[0]?.pubkey.equals(expectedLeaguePk)) return json({ error: 'wrong_league_pda' }, 400)
  if (!keys[3]?.pubkey.equals(creatorPk)) return json({ error: 'wrong_creator' }, 400)
  if (!keys[4]?.pubkey.equals(authority.publicKey)) return json({ error: 'wrong_authority' }, 400)
  if (!transaction.feePayer?.equals(creatorPk)) return json({ error: 'wrong_fee_payer' }, 400)

  // 5. Everything checks out — add the authority's partial signature.
  try {
    transaction.partialSign(authority)
  } catch (e) {
    console.error('partialSign failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }

  const serialized = transaction.serialize({ requireAllSignatures: false, verifySignatures: false })
  const serializedB64 = encodeBase64(serialized)

  return json({ tx: serializedB64 })
})
