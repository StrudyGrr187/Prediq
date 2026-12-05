// POST {} (x-cron-secret) — the withdrawal worker. One run at a time (lease).
//
// NO-RESEND GUARANTEE (docs/HYBRID-WALLET.md §4):
//   approved   build + sign → withdrawal_mark_signed (stores signature + raw tx,
//              only one caller can win) → ONLY THEN send → mark_submitted
//   signed /   never build a new transaction. Poll the stored signature:
//   submitted    finalized, no error → withdrawal_settle (pending → treasury)
//                on-chain error      → withdrawal_fail (hold back to the user)
//                unknown + finalized height past lastValidBlockHeight
//                                    → withdrawal_fail ('expired', can never land)
//                unknown, still valid → re-broadcast the SAME signed bytes
import { PublicKey } from 'npm:@solana/web3.js@1'
import { corsHeaders, json } from '../_shared/cors.ts'
import {
  associatedTokenAddress,
  buildSigned,
  connection,
  createAtaIdempotentIx,
  loadAsset,
  sendRaw,
  signatureOutcome,
  transferCheckedIx,
  treasuryKeypair,
  type AssetInfo,
} from '../_shared/custody.ts'
import { runJob } from '../_shared/jobs.ts'
import { secretMatches } from '../_shared/secret.ts'
import { serviceClient, type ServiceClient } from '../_shared/user-auth.ts'

interface WithdrawalRow {
  id: string
  asset: string
  amount: number
  destination: string
  destination_token_account: string
  status: 'approved' | 'signed' | 'submitted'
  signature: string | null
  raw_tx: string | null
  last_valid_block_height: number | null
}

type Step = 'sent' | 'settled' | 'failed' | 'pending' | 'skipped'

async function rpcOrThrow(db: ServiceClient, fn: string, args: Record<string, unknown>) {
  const { error } = await db.rpc(fn, args)
  if (error) throw new Error(`${fn}: ${error.message}`)
}

async function processOne(db: ServiceClient, asset: AssetInfo, w: WithdrawalRow): Promise<Step> {
  const conn = connection()

  if (w.status === 'approved') {
    if (w.asset !== asset.code) return 'skipped'
    const treasury = treasuryKeypair()
    const owner = new PublicKey(w.destination)
    const destAta = associatedTokenAddress(owner, asset.mint)
    if (destAta.toBase58() !== w.destination_token_account) throw new Error('destination_mismatch')

    const signed = await buildSigned(
      conn,
      treasury,
      [],
      [
        createAtaIdempotentIx(treasury.publicKey, destAta, owner, asset.mint),
        transferCheckedIx(
          associatedTokenAddress(treasury.publicKey, asset.mint),
          asset.mint,
          destAta,
          treasury.publicKey,
          BigInt(w.amount),
          asset.decimals,
        ),
      ],
    )
    // Persist first. If this fails, the signed bytes are dropped unsent.
    const { error } = await db.rpc('withdrawal_mark_signed', {
      p_id: w.id,
      p_signature: signed.signature,
      p_raw_tx: signed.raw,
      p_last_valid_block_height: signed.lastValidBlockHeight,
    })
    if (error) return 'skipped'
    await sendRaw(conn, signed.raw)
    await rpcOrThrow(db, 'withdrawal_mark_submitted', { p_id: w.id })
    return 'sent'
  }

  if (!w.signature || !w.raw_tx) throw new Error('signed_without_signature')
  const outcome = await signatureOutcome(conn, w.signature, w.last_valid_block_height)
  switch (outcome.kind) {
    case 'finalized':
      await rpcOrThrow(db, 'withdrawal_settle', { p_id: w.id })
      return 'settled'
    case 'failed':
      await rpcOrThrow(db, 'withdrawal_fail', { p_id: w.id, p_error: `onchain: ${outcome.error}` })
      return 'failed'
    case 'expired':
      await rpcOrThrow(db, 'withdrawal_fail', { p_id: w.id, p_error: 'expired' })
      return 'failed'
    case 'unknown':
      await sendRaw(conn, w.raw_tx).catch(() => undefined)
      if (w.status === 'signed') await rpcOrThrow(db, 'withdrawal_mark_submitted', { p_id: w.id })
      return 'pending'
    case 'pending':
      if (w.status === 'signed') await rpcOrThrow(db, 'withdrawal_mark_submitted', { p_id: w.id })
      return 'pending'
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)
  if (!(await secretMatches(req.headers.get('x-cron-secret'), Deno.env.get('CRON_SECRET')))) {
    return json({ error: 'unauthorized' }, 401)
  }

  const db = serviceClient()
  try {
    const result = await runJob(db, 'process-withdrawals', 170, async () => {
      const { data, error } = await db.rpc('withdrawals_next_batch', { p_limit: 10 })
      if (error) throw new Error(error.message)
      const rows = (data ?? []) as WithdrawalRow[]
      if (rows.length === 0) return { processed: 0 }

      const asset = await loadAsset(db)
      const steps: Record<Step | 'error', number> = {
        sent: 0,
        settled: 0,
        failed: 0,
        pending: 0,
        skipped: 0,
        error: 0,
      }
      for (const w of rows) {
        try {
          steps[await processOne(db, asset, w)] += 1
        } catch (e) {
          steps.error += 1
          console.error('withdrawal step failed', w.id, e instanceof Error ? e.message : 'unknown')
        }
      }
      return { processed: rows.length, ...steps }
    })
    return json(result)
  } catch (e) {
    console.error('process-withdrawals failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }
})
