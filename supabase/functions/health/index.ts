// GET|POST — uptime probe. 200 when healthy, 503 otherwise.
//   public:            { ok, checked_at }
//   with x-cron-secret: full report incl. jobs, invariants and solvency
//                       (on-chain treasury balance vs. ledger liabilities)
import { corsHeaders, json } from '../_shared/cors.ts'
import {
  associatedTokenAddress,
  connection,
  loadAsset,
  tokenBalance,
  treasuryKeypair,
} from '../_shared/custody.ts'
import { secretMatches } from '../_shared/secret.ts'
import { serviceClient } from '../_shared/user-auth.ts'

interface Health {
  ok: boolean
  checked_at: string
  liabilities?: { total_liabilities_units?: string }
  [key: string]: unknown
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'GET' && req.method !== 'POST')
    return json({ error: 'method not allowed' }, 405)

  const db = serviceClient()
  const { data, error } = await db.rpc('system_health')
  if (error || !data) return json({ ok: false, error: 'db_unavailable' }, 503)
  const health = data as Health

  let solvency: Record<string, unknown> = { checked: false }
  let solvent = true
  try {
    const asset = await loadAsset(db)
    const treasury = treasuryKeypair().publicKey
    const onchain = await tokenBalance(
      connection(),
      associatedTokenAddress(treasury, asset.mint),
      asset.mint,
    )
    // Decimal string, not the JSON number: exact beyond Number.MAX_SAFE_INTEGER.
    const units = health.liabilities?.total_liabilities_units
    if (typeof units !== 'string' || !/^\d+$/.test(units)) throw new Error('liabilities_missing')
    const liabilities = BigInt(units)
    solvent = onchain >= liabilities
    solvency = {
      checked: true,
      treasury: treasury.toBase58(),
      treasury_balance: onchain.toString(),
      total_liabilities: liabilities.toString(),
      solvent,
    }
  } catch (e) {
    solvency = { checked: false, error: e instanceof Error ? e.message : 'unknown' }
  }

  const ok = health.ok && solvent
  const detailed = await secretMatches(
    req.headers.get('x-cron-secret'),
    Deno.env.get('CRON_SECRET'),
  )
  const body = detailed ? { ...health, ok, solvency } : { ok, checked_at: health.checked_at }
  return json(body, ok ? 200 : 503)
})
