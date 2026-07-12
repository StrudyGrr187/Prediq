// POST { fields: SiwsFields, signature: base58 } -> { session, user }
//
// 1. Validates the fields, consumes the single-use nonce
// 2. Rebuilds the canonical SIWS message server-side (never trusts a client string)
// 3. Verifies the ed25519 signature against the wallet address
// 4. Gets/creates the Supabase auth user + public.users profile
// 5. Mints a session via admin magiclink + verifyOtp and returns it
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { ed25519 } from 'npm:@noble/curves@1/ed25519'
import bs58 from 'npm:bs58@6'
import { corsHeaders, json } from '../_shared/cors.ts'
import { buildSiwsMessage, SIWS_MAX_AGE_MS } from '../_shared/siws.ts'

const requestSchema = z.object({
  fields: z.object({
    domain: z.string().min(1).max(100),
    address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
    statement: z.string().min(1).max(200),
    uri: z.url(),
    nonce: z.string().min(16).max(128),
    issuedAt: z.iso.datetime(),
    chainId: z.enum(['solana:devnet', 'solana:mainnet']),
  }),
  signature: z.string().min(64).max(128),
})

/** Deterministic internal email for a wallet — never shown in the UI. */
async function walletEmail(address: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address))
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 32)}@wallet.prediq.internal`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { fields, signature } = parsed.data

  const expectedDomain = Deno.env.get('SITE_DOMAIN')
  if (expectedDomain && fields.domain !== expectedDomain) {
    return json({ error: 'domain mismatch' }, 401)
  }
  if (Math.abs(Date.now() - Date.parse(fields.issuedAt)) > SIWS_MAX_AGE_MS) {
    return json({ error: 'message expired' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  )

  // Consume the nonce: must exist, match the wallet, be unused and unexpired.
  const { data: nonceRow } = await admin
    .from('auth_nonces')
    .update({ used_at: new Date().toISOString() })
    .eq('nonce', fields.nonce)
    .eq('wallet_address', fields.address)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
    .select()
    .maybeSingle()
  if (!nonceRow) return json({ error: 'invalid or expired nonce' }, 401)

  // Verify ed25519 signature over the canonical message.
  let valid = false
  try {
    valid = ed25519.verify(
      bs58.decode(signature),
      new TextEncoder().encode(buildSiwsMessage(fields)),
      bs58.decode(fields.address),
    )
  } catch (_e) {
    valid = false
  }
  if (!valid) return json({ error: 'invalid signature' }, 401)

  // Get or create the auth user.
  const email = await walletEmail(fields.address)
  let userId: string | null = null
  const created = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { wallet_address: fields.address },
  })
  if (created.data.user) {
    userId = created.data.user.id
  } else {
    const { data: existing } = await admin
      .from('users')
      .select('id')
      .eq('wallet_address', fields.address)
      .maybeSingle()
    userId = existing?.id ?? null
  }
  if (!userId) {
    console.error('user lookup failed', created.error)
    return json({ error: 'internal error' }, 500)
  }

  const { error: profileError } = await admin
    .from('users')
    .upsert({ id: userId, wallet_address: fields.address }, { onConflict: 'id' })
  if (profileError) {
    console.error('profile upsert failed', profileError)
    return json({ error: 'internal error' }, 500)
  }

  // Mint a session: admin magiclink -> verify the hashed token server-side.
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  })
  if (linkError || !linkData) {
    console.error('generateLink failed', linkError)
    return json({ error: 'internal error' }, 500)
  }

  const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: sessionData, error: otpError } = await anon.auth.verifyOtp({
    type: 'magiclink',
    token_hash: linkData.properties.hashed_token,
  })
  if (otpError || !sessionData.session) {
    console.error('verifyOtp failed', otpError)
    return json({ error: 'internal error' }, 500)
  }

  return json({
    session: {
      access_token: sessionData.session.access_token,
      refresh_token: sessionData.session.refresh_token,
    },
    user: { id: userId, wallet_address: fields.address },
  })
})
