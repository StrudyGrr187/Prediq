// POST { fields, signature } (Authorization: the signed-in account) -> { wallet_address }
//
// Attaches a wallet to a Google/e-mail account. The SIWS nonce must have been
// requested by THIS account (siws-nonce purpose 'link'), the signature proves
// control of the wallet. One wallet per account, set once; a wallet that
// already belongs to another account is refused (no automatic merge).
import { corsHeaders, json } from '../_shared/cors.ts'
import { checkSiws, siwsRequestSchema } from '../_shared/siws-check.ts'
import { resolveAccount } from '../_shared/user-auth.ts'

const KNOWN = new Set(['already_linked', 'wallet_taken', 'invalid_address'])

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const ctx = await resolveAccount(req.headers.get('Authorization'))
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = siwsRequestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)

  const check = await checkSiws(ctx.admin, parsed.data, ctx.user.id)
  if (!check.ok) return json({ error: check.error }, check.status)

  const { error } = await ctx.admin.rpc('link_wallet', {
    p_user_id: ctx.user.id,
    p_address: parsed.data.fields.address,
  })
  if (error) {
    if (KNOWN.has(error.message)) return json({ error: error.message }, 409)
    console.error('link_wallet failed', error.message)
    return json({ error: 'internal error' }, 500)
  }
  return json({ wallet_address: parsed.data.fields.address })
})
