// POST { fields: SiwsFields, signature: base58 } -> { session, user }
//
// Sign in with a Solana wallet:
// 1. Strict SIWS check (domain, URI, chain, age, signature, login nonce)
// 2. Find the account that owns this wallet — whichever way it was created
//    (an earlier SIWS login, or a Google/e-mail account that linked it)
// 3. Otherwise create a wallet account. The wallet goes into app_metadata
//    (server-controlled); the profile trigger reads it from there only.
// 4. Mint a session via admin magiclink + verifyOtp and return it
import { corsHeaders, json } from '../_shared/cors.ts'
import { checkSiws, siwsRequestSchema } from '../_shared/siws-check.ts'
import { serviceClient } from '../_shared/user-auth.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

/** Deterministic internal email for a wallet — never shown in the UI. */
async function walletEmail(address: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(address))
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 32)}@wallet.prediq.internal`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const parsed = siwsRequestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const address = parsed.data.fields.address

  const admin = serviceClient()
  const check = await checkSiws(admin, parsed.data, null)
  if (!check.ok) return json({ error: check.error }, check.status)

  // 2. Existing owner of the wallet?
  const { data: owner } = await admin
    .from('users')
    .select('id')
    .eq('wallet_address', address)
    .maybeSingle()
  let userId = owner?.id ?? null

  // 3. New wallet account.
  if (!userId) {
    const created = await admin.auth.admin.createUser({
      email: await walletEmail(address),
      email_confirm: true,
      app_metadata: { provider: 'siws', providers: ['siws'], wallet_address: address },
    })
    userId = created.data.user?.id ?? null
    if (!userId) {
      // Lost a race against a parallel login for the same wallet.
      const { data: again } = await admin
        .from('users')
        .select('id')
        .eq('wallet_address', address)
        .maybeSingle()
      userId = again?.id ?? null
    }
    if (!userId) {
      console.error('wallet account creation failed', created.error?.message)
      return json({ error: 'internal error' }, 500)
    }
    // Belt and braces: the trigger set the wallet; link_wallet is a no-op then.
    const { error: linkErr } = await admin.rpc('link_wallet', {
      p_user_id: userId,
      p_address: address,
    })
    if (linkErr) {
      console.error('wallet bind failed', linkErr.message)
      return json({ error: 'internal error' }, 500)
    }
  }

  // 4. Session for that account (its auth e-mail may be a Google address).
  const { data: authUser, error: getErr } = await admin.auth.admin.getUserById(userId)
  const email = authUser?.user?.email
  if (getErr || !email) {
    console.error('auth user lookup failed', getErr?.message)
    return json({ error: 'internal error' }, 500)
  }
  const { data: linkData, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  })
  if (linkError || !linkData) {
    console.error('generateLink failed', linkError?.message)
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
    console.error('verifyOtp failed', otpError?.message)
    return json({ error: 'internal error' }, 500)
  }

  return json({
    session: {
      access_token: sessionData.session.access_token,
      refresh_token: sessionData.session.refresh_token,
    },
    user: { id: userId, wallet_address: address },
  })
})
