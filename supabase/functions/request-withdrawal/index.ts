// POST { amount, destination } (Authorization: signed-in account) -> { id, status, amount }
//
// Validates the target (a real wallet: on-curve, not the treasury, not a
// deposit address), derives its token account and books the hold
// user_cash → withdrawals_pending via withdrawal_request (limits, freeze and
// the auto-approve threshold are enforced in SQL). Sending happens later in
// process-withdrawals.
import { PublicKey } from 'npm:@solana/web3.js@1'
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import {
  associatedTokenAddress,
  isWalletAddress,
  loadAsset,
  treasuryKeypair,
} from '../_shared/custody.ts'
import { resolveAccount } from '../_shared/user-auth.ts'

const requestSchema = z.object({
  amount: z.number().int().positive().max(1_000_000_000_000),
  destination: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
})

const KNOWN = new Set([
  'withdrawals_disabled',
  'account_frozen',
  'below_min_withdrawal',
  'invalid_destination',
  'daily_limit',
  'insufficient_funds',
])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const ctx = await resolveAccount(req.headers.get('Authorization'))
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid_request' }, 400)
  const { amount, destination } = parsed.data

  if (!isWalletAddress(destination)) return json({ error: 'invalid_destination' }, 400)

  try {
    const asset = await loadAsset(ctx.admin)
    const owner = new PublicKey(destination)
    if (owner.equals(treasuryKeypair().publicKey)) {
      return json({ error: 'invalid_destination' }, 400)
    }
    const ata = associatedTokenAddress(owner, asset.mint)

    const { data, error } = await ctx.admin.rpc('withdrawal_request', {
      p_user_id: ctx.user.id,
      p_amount: amount,
      p_destination: destination,
      p_destination_token_account: ata.toBase58(),
    })
    if (error) {
      if (KNOWN.has(error.message)) return json({ error: error.message }, 409)
      console.error('withdrawal_request failed', error.message)
      return json({ error: 'internal error' }, 500)
    }
    return json(data)
  } catch (e) {
    console.error('request-withdrawal failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'withdrawals_unavailable' }, 503)
  }
})
