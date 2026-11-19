// POST { league_id } — authenticated, creator-only trigger for settlement.
// AUTHENTICATED. Thin wrapper (mirrors request-league-sync): the web client can
// never call settle-league directly — that function is gated by SETTLE_SECRET, a
// server-only secret. This verifies the caller is the league's creator, then
// calls settle-league internally with the server-held SETTLE_SECRET. All the
// money-guards (locked state, all fixtures final, member/tier counts, cancel
// fallback, idempotency) stay in settle-league — this only proves ownership and
// keeps the secret server-side. Primarily the Dev-Lifecycle "Settle (dev)" path.
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import { resolveUser } from '../_shared/user-auth.ts'

const requestSchema = z.object({ league_id: z.string().uuid() })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const ctx = await resolveUser(req.headers.get('Authorization'))
  if (!ctx) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id } = parsed.data

  const { data: league, error: leagueErr } = await ctx.admin
    .from('leagues')
    .select('creator_id, buy_in_lamports')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)
  if (league.creator_id !== ctx.user.id) return json({ error: 'not_creator' }, 403)
  if (Number(league.buy_in_lamports) <= 0) return json({ error: 'not_paid_league' }, 409)

  const settleSecret = Deno.env.get('SETTLE_SECRET')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!settleSecret || !serviceKey) return json({ error: 'internal error' }, 500)

  const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/settle-league`
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'x-settle-secret': settleSecret,
      },
      body: JSON.stringify({ league_id }),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) return json({ error: 'settle_failed', detail: body }, 502)
    return json({ ok: true, result: body })
  } catch (e) {
    console.error('settle-league call failed', e instanceof Error ? e.message : e)
    return json({ error: 'settle_failed' }, 502)
  }
})
