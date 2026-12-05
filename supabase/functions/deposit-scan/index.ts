// POST {} — two callers:
//   * scheduler (x-cron-secret): scans every deposit address (job lease)
//   * signed-in user ("Einzahlung prüfen"): scans only their own address
//
// Per address:
//   1. A sweep in flight? Resolve it from its stored signature:
//      finalized → deposit_credit (key deposit:<sig>, posts once)
//      failed / expired-unseen → deposit_fail (tokens are still there; the next
//      scan sweeps again)   pending/unknown → re-broadcast the SAME bytes
//   2. Otherwise read the token balance; ≥ min_deposit → build + sign the sweep,
//      persist it (deposit_prepare_sweep) and only THEN send it.
import { PublicKey } from 'npm:@solana/web3.js@1'
import { corsHeaders, json } from '../_shared/cors.ts'
import {
  associatedTokenAddress,
  buildSigned,
  configNumber,
  connection,
  depositKeypair,
  loadAsset,
  sendRaw,
  signatureOutcome,
  tokenBalance,
  transferCheckedIx,
  treasuryKeypair,
  type AssetInfo,
} from '../_shared/custody.ts'
import { runJob } from '../_shared/jobs.ts'
import { secretMatches } from '../_shared/secret.ts'
import { resolveAccount, serviceClient, type ServiceClient } from '../_shared/user-auth.ts'

interface AddressRow {
  user_id: string
  address: string
  token_account: string
}

interface OpenSweep {
  id: string
  sweep_signature: string
  sweep_raw_tx: string
  last_valid_block_height: number | null
}

type ScanResult = 'credited' | 'swept' | 'pending' | 'failed' | 'empty' | 'error'

async function scanAddress(
  db: ServiceClient,
  asset: AssetInfo,
  row: AddressRow,
): Promise<ScanResult> {
  const conn = connection()

  const { data: open } = await db
    .from('deposits')
    .select('id, sweep_signature, sweep_raw_tx, last_valid_block_height')
    .eq('deposit_address', row.address)
    .eq('status', 'sweeping')
    .maybeSingle<OpenSweep>()

  if (open) {
    const outcome = await signatureOutcome(conn, open.sweep_signature, open.last_valid_block_height)
    if (outcome.kind === 'finalized') {
      const { error } = await db.rpc('deposit_credit', { p_deposit_id: open.id })
      if (error) throw new Error(`deposit_credit: ${error.message}`)
      return 'credited'
    }
    if (outcome.kind === 'failed' || outcome.kind === 'expired') {
      const reason = outcome.kind === 'failed' ? outcome.error : 'expired_unseen'
      const { error } = await db.rpc('deposit_fail', { p_deposit_id: open.id, p_error: reason })
      if (error) throw new Error(`deposit_fail: ${error.message}`)
      return 'failed'
    }
    if (outcome.kind === 'unknown') await sendRaw(conn, open.sweep_raw_tx).catch(() => undefined)
    return 'pending'
  }

  // Derivation must reproduce the stored address — otherwise the secret changed.
  const keypair = await depositKeypair(row.user_id)
  if (keypair.publicKey.toBase58() !== row.address) throw new Error('derivation_mismatch')
  const ata = new PublicKey(row.token_account)
  if (!associatedTokenAddress(keypair.publicKey, asset.mint).equals(ata)) {
    throw new Error('token_account_mismatch')
  }

  const balance = await tokenBalance(conn, ata, asset.mint)
  const minDeposit = BigInt(await configNumber(db, 'min_deposit', 1_000_000))
  if (balance < minDeposit) return 'empty'

  const treasury = treasuryKeypair()
  const treasuryAta = associatedTokenAddress(treasury.publicKey, asset.mint)
  const signed = await buildSigned(
    conn,
    treasury,
    [keypair],
    [transferCheckedIx(ata, asset.mint, treasuryAta, keypair.publicKey, balance, asset.decimals)],
  )

  const { error: prepErr } = await db.rpc('deposit_prepare_sweep', {
    p_address: row.address,
    // Exact decimal string: token amounts can exceed Number.MAX_SAFE_INTEGER,
    // and the ledger must credit exactly what the sweep moves.
    p_amount: balance.toString(),
    p_signature: signed.signature,
    p_raw_tx: signed.raw,
    p_last_valid_block_height: signed.lastValidBlockHeight,
  })
  // Not persisted → never sent (e.g. a parallel scan already holds this address).
  if (prepErr) return 'pending'

  await sendRaw(conn, signed.raw)
  return 'swept'
}

async function scan(db: ServiceClient, userId: string | null) {
  const asset = await loadAsset(db)
  let query = db
    .from('deposit_addresses')
    .select('user_id, address, token_account')
    .eq('asset', asset.code)
    .order('last_scanned_at', { ascending: true, nullsFirst: true })
    .limit(userId ? 1 : 100)
  if (userId) query = query.eq('user_id', userId)
  const { data: rows, error } = await query
  if (error) throw new Error(error.message)

  const counts: Record<ScanResult, number> = {
    credited: 0,
    swept: 0,
    pending: 0,
    failed: 0,
    empty: 0,
    error: 0,
  }
  let last: ScanResult = 'empty'
  for (const row of (rows ?? []) as AddressRow[]) {
    try {
      last = await scanAddress(db, asset, row)
    } catch (e) {
      last = 'error'
      console.error('deposit scan failed', row.address, e instanceof Error ? e.message : 'unknown')
    }
    counts[last] += 1
    await db
      .from('deposit_addresses')
      .update({ last_scanned_at: new Date().toISOString() })
      .eq('address', row.address)
  }
  return { counts, last }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  try {
    if (await secretMatches(req.headers.get('x-cron-secret'), Deno.env.get('CRON_SECRET'))) {
      const db = serviceClient()
      const result = await runJob(
        db,
        'deposit-scan',
        120,
        async () => (await scan(db, null)).counts,
      )
      return json(result)
    }

    const ctx = await resolveAccount(req.headers.get('Authorization'))
    if (!ctx) return json({ error: 'unauthorized' }, 401)
    const { last } = await scan(ctx.admin, ctx.user.id)
    return json({ status: last })
  } catch (e) {
    console.error('deposit-scan failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'deposits_unavailable' }, 503)
  }
})
