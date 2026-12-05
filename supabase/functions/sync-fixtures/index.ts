// POST { mode: 'schedule' | 'results', competition_id?, season? }
//
// Global fixture sync, keyed by competition — NOT per league. Leagues merely
// reference a (competition_id, season); many leagues share one competition and
// therefore one sync. Protected by a CRON_SECRET header so only the scheduler
// (or an admin) can trigger it.
//
// Rate-limit strategy (API-Football free tier ≈ 100 req/day):
//   * schedule: pull the full season's fixtures, at most once every 12h per
//     competition (upserts are idempotent on external_id).
//   * results: only call the API for a competition that actually has a fixture
//     kicking off within the polling window (kickoff-30m … kickoff+3h). No
//     window ⇒ no request.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import { secretMatches } from '../_shared/secret.ts'
import { mapApiFixture, type RawApiFixture } from '../_shared/api-football.ts'

const requestSchema = z.object({
  mode: z.enum(['schedule', 'results']).default('results'),
  competition_id: z.number().int().optional(),
  season: z.string().optional(),
})

const apiFixtureSchema = z.object({
  fixture: z.object({
    id: z.number().int(),
    date: z.string(),
    status: z.object({ short: z.string() }),
  }),
  league: z.object({
    id: z.number().int(),
    season: z.union([z.number(), z.string()]),
    round: z.string().nullable().default(null),
  }),
  teams: z.object({
    home: z.object({ id: z.number().int(), name: z.string(), logo: z.string().nullable() }),
    away: z.object({ id: z.number().int(), name: z.string(), logo: z.string().nullable() }),
  }),
  goals: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
  score: z.object({
    fulltime: z.object({ home: z.number().nullable(), away: z.number().nullable() }),
  }),
})

const apiResponseSchema = z.object({ response: z.array(z.unknown()) })

const SCHEDULE_THROTTLE_MS = 12 * 60 * 60 * 1000
const WINDOW_BEFORE_MS = 30 * 60 * 1000
const WINDOW_AFTER_MS = 3 * 60 * 60 * 1000

interface Target {
  competition_id: number
  season: string
}

function admin() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Distinct (competition, season) pairs referenced by currently-active leagues. */
async function activeTargets(db: ReturnType<typeof admin>): Promise<Target[]> {
  const { data, error } = await db
    .from('leagues')
    .select('competition_id, season')
    .not('competition_id', 'is', null)
    .not('season', 'is', null)
    .in('status', ['open', 'live'])
  if (error) throw error

  const seen = new Map<string, Target>()
  for (const row of data ?? []) {
    if (row.competition_id === null || row.season === null) continue
    const key = `${row.competition_id}:${row.season}`
    if (!seen.has(key))
      seen.set(key, { competition_id: row.competition_id, season: String(row.season) })
  }
  return [...seen.values()]
}

async function fetchFixtures(competitionId: number, season: string): Promise<RawApiFixture[]> {
  const base = Deno.env.get('API_FOOTBALL_BASE') ?? 'https://v3.football.api-sports.io'
  const key = Deno.env.get('API_FOOTBALL_KEY')
  if (!key) throw new Error('missing_api_key')

  const url = `${base}/fixtures?league=${competitionId}&season=${encodeURIComponent(season)}`
  const res = await fetch(url, { headers: { 'x-apisports-key': key } })
  if (!res.ok) throw new Error(`api_football_${res.status}`)

  const parsed = apiResponseSchema.parse(await res.json())
  const fixtures: RawApiFixture[] = []
  for (const item of parsed.response) {
    const ok = apiFixtureSchema.safeParse(item)
    if (ok.success) fixtures.push(ok.data as RawApiFixture)
  }
  return fixtures
}

async function upsertFixtures(
  db: ReturnType<typeof admin>,
  raws: RawApiFixture[],
): Promise<number> {
  if (raws.length === 0) return 0
  const rows = raws.map(mapApiFixture).map((f) => ({ ...f, updated_at: new Date().toISOString() }))
  const { error } = await db.from('fixtures').upsert(rows, { onConflict: 'external_id' })
  if (error) throw error
  return rows.length
}

/** True if this competition has a fixture kicking off inside the polling window. */
async function hasLiveWindow(db: ReturnType<typeof admin>, t: Target): Promise<boolean> {
  const now = Date.now()
  const { count, error } = await db
    .from('fixtures')
    .select('external_id', { count: 'exact', head: true })
    .eq('competition_id', t.competition_id)
    .eq('season', t.season)
    .in('status', ['scheduled', 'live'])
    .gte('kickoff_at', new Date(now - WINDOW_AFTER_MS).toISOString())
    .lte('kickoff_at', new Date(now + WINDOW_BEFORE_MS).toISOString())
  if (error) throw error
  return (count ?? 0) > 0
}

async function shouldSchedule(db: ReturnType<typeof admin>, t: Target): Promise<boolean> {
  const { data } = await db
    .from('competition_syncs')
    .select('schedule_synced_at')
    .eq('competition_id', t.competition_id)
    .eq('season', t.season)
    .maybeSingle()
  const last = data?.schedule_synced_at ? Date.parse(data.schedule_synced_at) : 0
  return Date.now() - last > SCHEDULE_THROTTLE_MS
}

async function recordSync(
  db: ReturnType<typeof admin>,
  t: Target,
  mode: 'schedule' | 'results',
  error: string | null,
) {
  const now = new Date().toISOString()
  await db.from('competition_syncs').upsert(
    {
      competition_id: t.competition_id,
      season: t.season,
      ...(mode === 'schedule' ? { schedule_synced_at: now } : { results_synced_at: now }),
      last_error: error,
      updated_at: now,
    },
    { onConflict: 'competition_id,season' },
  )
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)

  const secret = Deno.env.get('CRON_SECRET')
  if (!(await secretMatches(req.headers.get('x-cron-secret'), secret))) {
    return json({ error: 'unauthorized' }, 401)
  }

  const parsed = requestSchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) return json({ error: 'invalid request' }, 400)
  const { mode, competition_id, season } = parsed.data

  const db = admin()
  const targets: Target[] =
    competition_id !== undefined && season !== undefined
      ? [{ competition_id, season }]
      : await activeTargets(db)

  const results: Array<{ target: Target; synced: number; skipped?: string; error?: string }> = []

  // Simulated competitions (Prediq Testliga) are driven in-database by sim_run;
  // they must never hit API-Football nor be overwritten by it.
  const { data: simRows, error: simErr } = await db
    .from('competitions')
    .select('competition_id')
    .eq('provider', 'simulated')
  if (simErr) return json({ error: 'internal error' }, 500)
  const simulated = new Set((simRows ?? []).map((r) => r.competition_id))

  for (const t of targets) {
    if (simulated.has(t.competition_id)) {
      results.push({ target: t, synced: 0, skipped: 'simulated' })
      continue
    }
    try {
      if (mode === 'schedule' && !(await shouldSchedule(db, t))) {
        results.push({ target: t, synced: 0, skipped: 'throttled' })
        continue
      }
      if (mode === 'results' && !(await hasLiveWindow(db, t))) {
        results.push({ target: t, synced: 0, skipped: 'no_window' })
        continue
      }

      const raws = await fetchFixtures(t.competition_id, t.season)
      const synced = await upsertFixtures(db, raws)
      await recordSync(db, t, mode, null)
      results.push({ target: t, synced })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'unknown'
      console.error('sync failed', t, message)
      await recordSync(db, t, mode, message).catch(() => undefined)
      results.push({ target: t, synced: 0, error: message })
    }
  }

  // Scheduled runs show up in job_runs / health (targeted calls do not).
  if (competition_id === undefined) {
    const failed = results.filter((r) => r.error)
    const { data: runId } = await db.rpc('job_start', {
      p_job: 'sync-fixtures',
      p_lease_seconds: 60,
    })
    if (runId !== null) {
      await db.rpc('job_finish', {
        p_run_id: runId,
        p_ok: failed.length === 0,
        p_details: { mode, targets: results.length, failed: failed.length },
        p_error: failed.length
          ? failed
              .map((r) => r.error)
              .join('; ')
              .slice(0, 900)
          : null,
      })
    }
  }

  return json({ mode, results })
})
