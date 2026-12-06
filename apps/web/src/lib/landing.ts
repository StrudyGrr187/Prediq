import { z } from 'zod'
import { fixtureSchema, type Fixture } from '@prediq/shared'
import { supabase } from './supabase'

const SHOWCASE_SELECT =
  'external_id, competition_id, season, round, matchday, kickoff_at, home, away, home_id, away_id, home_crest, away_crest, status, result'

const HOUR = 3_600_000

/**
 * Matches around "now" for the public start page — fixtures are readable
 * without an account. Covers the last three hours (results) to the next twelve.
 */
export async function fetchShowcaseFixtures(now = Date.now()): Promise<Fixture[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('fixtures')
    .select(SHOWCASE_SELECT)
    .gte('kickoff_at', new Date(now - 3 * HOUR).toISOString())
    .lte('kickoff_at', new Date(now + 12 * HOUR).toISOString())
    .in('status', ['scheduled', 'live', 'finished'])
    .order('kickoff_at', { ascending: true })
    .limit(60)
  if (error) throw new Error(error.message)
  return z.array(fixtureSchema).parse(data ?? [])
}

/** Kicked off but not final yet (the sync may lag the kickoff by a minute). */
export function isInPlay(f: Fixture, now = Date.now()): boolean {
  return f.status === 'live' || (f.status === 'scheduled' && Date.parse(f.kickoff_at) <= now)
}

/** Rail order: what is live, then the next kickoffs, then the latest results. */
export function orderShowcase(fixtures: Fixture[], now = Date.now(), max = 12): Fixture[] {
  const live = fixtures.filter((f) => isInPlay(f, now))
  const upcoming = fixtures.filter(
    (f) => f.status === 'scheduled' && Date.parse(f.kickoff_at) > now,
  )
  const finished = fixtures
    .filter((f) => f.status === 'finished')
    .sort((a, b) => Date.parse(b.kickoff_at) - Date.parse(a.kickoff_at))
  return [...live, ...upcoming.slice(0, 6), ...finished.slice(0, 6)].slice(0, max)
}
