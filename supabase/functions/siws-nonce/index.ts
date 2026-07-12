// POST { address } -> { nonce, issuedAt }
// Stores a single-use nonce (5 min TTL) bound to the wallet address.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import { SIWS_MAX_AGE_MS } from '../_shared/siws.ts'

const requestSchema = z.object({
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
})

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid address' }, 400)

  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const nonce = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const issuedAt = new Date().toISOString()

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const { error } = await admin.from('auth_nonces').insert({
    nonce,
    wallet_address: parsed.data.address,
    expires_at: new Date(Date.now() + SIWS_MAX_AGE_MS).toISOString(),
  })
  if (error) {
    console.error('nonce insert failed', error)
    return json({ error: 'internal error' }, 500)
  }

  return json({ nonce, issuedAt })
})
