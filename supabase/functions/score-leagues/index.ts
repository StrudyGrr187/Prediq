// POST { league_id? }
//
// Recomputes standings for active leagues from predictions + finished fixtures.
// Deterministic and idempotent: every run rebuilds each user's score from
// scratch (never accumulates), so re-running is a no-op. Protected by
// CRON_SECRET. Writes are batched into a single upsert per league and only for
// rows that actually changed, to keep the scores realtime fanout quiet.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'
import { corsHeaders, json } from '../_shared/cors.ts'
import { runJob } from '../_shared/jobs.ts'
import { secretMatches } from '../_shared/secret.ts'
import {
  aggregateUserScore,
  assignRanks,
  type MatchScore,
  type ScoringWeights,
  type UserPrediction,
} from '../_shared/scoring.ts'

const requestSchema = z.object({ league_id: z.string().uuid().optional() })

const weightsSchema = z.object({
  exact: z.number().int(),
  goal_diff: z.number().int(),
  tendency: z.number().int(),
})

function admin() {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

type Db = ReturnType<typeof admin>

interface LeagueRow {
  id: string
  competition_id: number
  season: string
  scoring_ruleset: ScoringWeights
  matchday_from: number | null
  matchday_to: number | null
}

async function activeLeagues(db: Db, leagueId?: string): Promise<LeagueRow[]> {
  let query = db
    .from('leagues')
    .select('id, competition_id, season, scoring_ruleset, matchday_from, matchday_to')
    .not('competition_id', 'is', null)
    .not('season', 'is', null)
    .in('status', ['open', 'live'])
  if (leagueId) query = query.eq('id', leagueId)

  const { data, error } = await query
  if (error) throw error
  const rows: LeagueRow[] = []
  for (const l of data ?? []) {
    if (l.competition_id === null || l.season === null) continue
    // Parse per league: one malformed ruleset must never abort the run for
    // every other league (it only skips its own league, logged for the admin).
    const weights = weightsSchema.safeParse(l.scoring_ruleset)
    if (!weights.success) {
      console.error('invalid scoring_ruleset, league skipped', l.id)
      continue
    }
    rows.push({
      id: l.id,
      competition_id: l.competition_id as number,
      season: String(l.season),
      scoring_ruleset: weights.data,
      matchday_from: typeof l.matchday_from === 'number' ? l.matchday_from : null,
      matchday_to: typeof l.matchday_to === 'number' ? l.matchday_to : null,
    })
  }
  return rows
}

async function scoreLeague(db: Db, league: LeagueRow): Promise<{ changed: number }> {
  // Settlement freshness: scored_at is the START of this run. A result written
  // after this instant makes the scores stale again (settle_league_ledger).
  const startedAt = new Date().toISOString()

  // 1. Finished fixtures only — live scores are display-only, never graded.
  //    A league with a matchday range only counts fixtures inside it.
  let fixturesQuery = db
    .from('fixtures')
    .select('external_id, result')
    .eq('competition_id', league.competition_id)
    .eq('season', league.season)
    .eq('status', 'finished')
    .not('result', 'is', null)
  if (league.matchday_from !== null && league.matchday_to !== null) {
    fixturesQuery = fixturesQuery
      .gte('matchday', league.matchday_from)
      .lte('matchday', league.matchday_to)
  }
  const { data: fixtures, error: fErr } = await fixturesQuery
  if (fErr) throw fErr

  const results = new Map<number, MatchScore>()
  const finishedIds: number[] = []
  for (const f of fixtures ?? []) {
    const r = f.result as { home?: number; away?: number } | null
    if (!r || typeof r.home !== 'number' || typeof r.away !== 'number') continue
    results.set(f.external_id, { home: r.home, away: r.away })
    finishedIds.push(f.external_id)
  }

  // 2. Lock the tips whose fixtures have been graded (audit stamp; RLS/RPC
  //    already block edits after kickoff).
  if (finishedIds.length > 0) {
    await db
      .from('predictions')
      .update({ locked_at: new Date().toISOString() })
      .eq('league_id', league.id)
      .in('fixture_id', finishedIds)
      .is('locked_at', null)
  }

  // 3. Members + their tips + current standings.
  const [membersRes, predsRes, scoresRes] = await Promise.all([
    db.from('league_members').select('user_id').eq('league_id', league.id),
    db
      .from('predictions')
      .select('user_id, fixture_id, predicted_home, predicted_away')
      .eq('league_id', league.id),
    db
      .from('scores')
      .select('user_id, points, exact_hits, goal_diff_hits, tendency_hits, predicted_count, rank')
      .eq('league_id', league.id),
  ])
  if (membersRes.error) throw membersRes.error
  if (predsRes.error) throw predsRes.error
  if (scoresRes.error) throw scoresRes.error

  const byUser = new Map<string, UserPrediction[]>()
  for (const p of predsRes.data ?? []) {
    const list = byUser.get(p.user_id) ?? []
    list.push({
      fixtureId: p.fixture_id,
      predicted: { home: p.predicted_home, away: p.predicted_away },
    })
    byUser.set(p.user_id, list)
  }

  // 4. Recompute every member from scratch, then rank.
  const computed = (membersRes.data ?? []).map((m) => {
    const agg = aggregateUserScore(byUser.get(m.user_id) ?? [], results, league.scoring_ruleset)
    return { userId: m.user_id, ...agg }
  })
  const ranked = assignRanks(computed)

  // 5. Detect whether anything changed, then write ALL rows if so.
  // Writing every row (not just the diff) ensures `previous_rank` is always
  // fresh — otherwise stable positions keep a stale delta forever.
  const existing = new Map(scoresRes.data?.map((s) => [s.user_id, s]) ?? [])
  const now = new Date().toISOString()

  const hasChanges = ranked.some((e) => {
    const prev = existing.get(e.userId)
    return (
      !prev ||
      prev.points !== e.points ||
      prev.exact_hits !== e.exactHits ||
      prev.goal_diff_hits !== e.goalDiffHits ||
      prev.tendency_hits !== e.tendencyHits ||
      prev.predicted_count !== e.predictedCount ||
      prev.rank !== e.rank
    )
  })

  if (hasChanges) {
    const rows = ranked.map((e) => ({
      league_id: league.id,
      user_id: e.userId,
      points: e.points,
      exact_hits: e.exactHits,
      goal_diff_hits: e.goalDiffHits,
      tendency_hits: e.tendencyHits,
      predicted_count: e.predictedCount,
      rank: e.rank,
      previous_rank: existing.get(e.userId)?.rank ?? null,
      updated_at: now,
    }))

    const { error } = await db.from('scores').upsert(rows, { onConflict: 'league_id,user_id' })
    if (error) throw error
  }

  const { error: stampErr } = await db
    .from('leagues')
    .update({ scored_at: startedAt })
    .eq('id', league.id)
  if (stampErr) throw stampErr

  return { changed: hasChanges ? ranked.length : 0 }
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

  const db = admin()
  const run = async () => {
    const leagues = await activeLeagues(db, parsed.data.league_id)
    const results: Array<{ league_id: string; changed?: number; error?: string }> = []
    for (const league of leagues) {
      try {
        const { changed } = await scoreLeague(db, league)
        results.push({ league_id: league.id, changed })
      } catch (e) {
        const message = e instanceof Error ? e.message : 'unknown'
        console.error('scoring failed', league.id, message)
        results.push({ league_id: league.id, error: message })
      }
    }
    return results
  }

  try {
    // A full run is a scheduled job (lease + job_runs); a single league is not.
    if (parsed.data.league_id) return json({ scored: await run() })
    const result = await runJob(db, 'score-leagues', 110, async () => {
      const scored = await run()
      return {
        leagues: scored.length,
        changed: scored.filter((r) => (r.changed ?? 0) > 0).length,
        errors: scored.filter((r) => r.error).length,
      }
    })
    return json(result)
  } catch (e) {
    console.error('score-leagues failed', e instanceof Error ? e.message : 'unknown')
    return json({ error: 'internal error' }, 500)
  }
})
