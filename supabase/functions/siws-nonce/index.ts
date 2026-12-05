// POST { address, purpose? } -> { nonce, issuedAt }
// Stores a single-use nonce (5 min TTL) bound to the wallet address.
//   purpose 'login' (default): no session needed, nonce has no user_id
//   purpose 'link': requires a session; the nonce is bound to that user, so only
//                   they can use it to attach the wallet (link-wallet)
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import { SIWS_MAX_AGE_MS } from '../_shared/siws.ts'
import { resolveAccount, serviceClient } from '../_shared/user-auth.ts'

const requestSchema = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  purpose: z.enum(['login', 'link']).default('login'),
})

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid address' }, 400)

  let userId: string | null = null
  if (parsed.data.purpose === 'link') {
    const ctx = await resolveAccount(req.headers.get('Authorization'))
    if (!ctx) return json({ error: 'unauthorized' }, 401)
    userId = ctx.user.id
  }

  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const issuedAt = new Date().toISOString()

  const { error } = await serviceClient()
    .from('auth_nonces')
    .insert({
      nonce,
      wallet_address: parsed.data.address,
      user_id: userId,
      expires_at: new Date(Date.now() + SIWS_MAX_AGE_MS).toISOString(),
    })
  if (error) {
    console.error('nonce insert failed', error.message)
    return json({ error: 'internal error' }, 500)
  }

  return json({ nonce, issuedAt })
})
