// POST {} (Authorization: signed-in account) -> { address, token_account, mint, cluster }
//
// Returns the caller's personal deposit address. Deterministic (derived key),
// so calling it again always yields the same address. The token account is
// created on first use with the treasury as rent payer, so plain wallet
// transfers to the address work without the sender creating it.
import { corsHeaders, json } from '../_shared/cors.ts'
import {
  associatedTokenAddress,
  buildSigned,
  connection,
  createAtaIdempotentIx,
  depositKeypair,
  loadAsset,
  sendRaw,
  treasuryKeypair,
  waitForSignature,
} from '../_shared/custody.ts'
import { resolveAccount } from '../_shared/user-auth.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const ctx = await resolveAccount(req.headers.get('Authorization'))
  if (!ctx) return json({ error: 'unauthorized' }, 401)
  if (ctx.user.frozen) return json({ error: 'account_frozen' }, 403)

  try {
    const asset = await loadAsset(ctx.admin)
    const owner = (await depositKeypair(ctx.user.id)).publicKey
    const ata = associatedTokenAddress(owner, asset.mint)

    const { error: regErr } = await ctx.admin.rpc('register_deposit_address', {
      p_user_id: ctx.user.id,
      p_asset: asset.code,
      p_address: owner.toBase58(),
      p_token_account: ata.toBase58(),
    })
    if (regErr) {
      console.error('register_deposit_address failed', regErr.message)
      return json({ error: 'internal error' }, 500)
    }

    const conn = connection()
    if (!(await conn.getAccountInfo(ata, 'confirmed'))) {
      const treasury = treasuryKeypair()
      const signed = await buildSigned(
        conn,
        treasury,
        [],
        [createAtaIdempotentIx(treasury.publicKey, ata, owner, asset.mint)],
      )
      await sendRaw(conn, signed.raw)
      // Without the token account a transfer to this address fails, so never
      // hand out an address whose account is not confirmed on-chain. A retry
      // re-checks getAccountInfo and succeeds once the creation has landed.
      const outcome = await waitForSignature(conn, signed.signature, 'confirmed', 20_000)
      if (outcome !== 'reached') {
        console.error('deposit token account not confirmed', outcome)
        return json({ error: 'deposits_unavailable' }, 503)
      }
    }

    return json({
      address: owner.toBase58(),
      token_account: ata.toBase58(),
      mint: asset.mint.toBase58(),
      decimals: asset.decimals,
      cluster: Deno.env.get('SOLANA_CLUSTER') ?? 'devnet',
    })
  } catch (e) {
    console.error('deposit-address failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'deposits_unavailable' }, 503)
  }
})
