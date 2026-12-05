// POST { league_id } — authenticated, creator-only trigger for a schedule sync.
//
// The web client must NEVER call sync-fixtures directly: that function is gated
// by CRON_SECRET (a server-only secret). This thin function verifies the caller
// is signed in and is the league's creator, then calls sync-fixtures internally
// with the server-held CRON_SECRET, scoped to exactly this league's bound
// competition + season. The 12h schedule throttle in sync-fixtures still caps
// abuse, so repeated presses can't burn the API-Football quota.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'

const requestSchema = z.object({ league_id: z.string().uuid() })

function serviceClient() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'unauthorized' }, 401)

  const parsed = requestSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { league_id } = parsed.data

  // Verify the caller's JWT (forwarded from the gateway) and get their user id.
  const userClient = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_ANON_KEY')!,
    { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false } },
  )
  const {
    data: { user },
  } = await userClient.auth.getUser()
  if (!user) return json({ error: 'unauthorized' }, 401)

  // Creator check + resolve the bound competition, past RLS.
  const admin = serviceClient()
  const { data: league, error: leagueErr } = await admin
    .from('leagues')
    .select('creator_id, competition_id, season')
    .eq('id', league_id)
    .maybeSingle()
  if (leagueErr) return json({ error: 'internal error' }, 500)
  if (!league) return json({ error: 'not_found' }, 404)
  if (league.creator_id !== user.id) return json({ error: 'not_creator' }, 403)
  if (league.competition_id === null || league.season === null) {
    return json({ error: 'league_not_bound' }, 409)
  }

  const cronSecret = Deno.env.get('CRON_SECRET')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!cronSecret || !serviceKey) return json({ error: 'internal error' }, 500)

  // Internal call to sync-fixtures with the server-held CRON_SECRET, scoped to
  // this competition + season. The service-role bearer satisfies the functions
  // gateway; x-cron-secret satisfies sync-fixtures' own guard.
  const syncUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/sync-fixtures`
  try {
    const res = await fetch(syncUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'x-cron-secret': cronSecret,
      },
      body: JSON.stringify({
        mode: 'schedule',
        competition_id: league.competition_id,
        season: String(league.season),
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const body = await res.json().catch(() => null)
    if (!res.ok) {
      console.error('sync-fixtures returned', res.status, body)
      return json({ error: 'sync_failed', detail: body }, 502)
    }

    // sync-fixtures reports per-target failures in a 200 response so a batch
    // can continue. For this single-league request, surface that failure as an
    // HTTP error; otherwise the browser would show a permanent loading state.
    const failed = Array.isArray(body?.results)
      ? body.results.find((result: { error?: string }) => result.error)
      : null
    if (failed) return json({ error: 'sync_failed', detail: failed }, 502)

    return json({ ok: true, result: body })
  } catch (e) {
    const isTimeout = e instanceof DOMException && e.name === 'TimeoutError'
    console.error('sync-fixtures call failed', e instanceof Error ? e.message : e)
    return json({ error: isTimeout ? 'sync_timeout' : 'sync_failed' }, isTimeout ? 504 : 502)
  }
})
