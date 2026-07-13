// Pure API-Football → fixtures mapping. Dependency-free on purpose: no npm:
// imports and no Deno globals, so the repo's Vitest runner can import and test
// it directly (see packages/shared/src/__tests__/api-football.test.ts). The
// Zod validation of the raw HTTP payload lives in sync-fixtures/index.ts.

/** The slice of an API-Football v3 `/fixtures` item that we consume. */
export interface RawApiFixture {
  fixture: {
    id: number
    date: string
    status: { short: string }
  }
  league: {
    id: number
    season: number | string
    round: string | null
  }
  teams: {
    home: { id: number; name: string; logo: string | null }
    away: { id: number; name: string; logo: string | null }
  }
  goals: { home: number | null; away: number | null }
  score: {
    fulltime: { home: number | null; away: number | null }
  }
}

export type FixtureStatus = 'scheduled' | 'live' | 'finished' | 'postponed' | 'cancelled'

export interface FixtureUpsert {
  external_id: number
  competition_id: number
  season: string
  round: string | null
  matchday: number | null
  kickoff_at: string
  home: string
  away: string
  home_id: number
  away_id: number
  home_crest: string | null
  away_crest: string | null
  status: FixtureStatus
  result: { home: number; away: number } | null
}

const LIVE = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'SUSP', 'INT', 'LIVE'])
const FINISHED = new Set(['FT', 'AET', 'PEN'])
const POSTPONED = new Set(['PST'])
const CANCELLED = new Set(['CANC', 'ABD', 'AWD', 'WO'])

/** Collapse API-Football's ~20 status codes to our five buckets. */
export function normalizeStatus(short: string): FixtureStatus {
  if (FINISHED.has(short)) return 'finished'
  if (LIVE.has(short)) return 'live'
  if (POSTPONED.has(short)) return 'postponed'
  if (CANCELLED.has(short)) return 'cancelled'
  return 'scheduled' // NS, TBD and anything unknown stay tippable/pending
}

/** Extract the trailing round number, e.g. "Regular Season - 24" → 24. */
export function parseMatchday(round: string | null): number | null {
  if (!round) return null
  const match = round.match(/(\d+)\s*$/)
  return match ? Number.parseInt(match[1]!, 10) : null
}

/**
 * The score we grade against. Always the 90-minute (full-time) result, so
 * matches decided in extra time or on penalties (AET / PEN) score by the
 * regulation scoreline. Null unless the match is live or finished with data.
 */
export function deriveResult(raw: RawApiFixture): { home: number; away: number } | null {
  const status = normalizeStatus(raw.fixture.status.short)

  if (status === 'finished') {
    const ft = raw.score.fulltime
    const home = ft.home ?? raw.goals.home
    const away = ft.away ?? raw.goals.away
    if (home === null || away === null) return null
    return { home, away }
  }

  if (status === 'live') {
    return { home: raw.goals.home ?? 0, away: raw.goals.away ?? 0 }
  }

  return null
}

export function mapApiFixture(raw: RawApiFixture): FixtureUpsert {
  return {
    external_id: raw.fixture.id,
    competition_id: raw.league.id,
    season: String(raw.league.season),
    round: raw.league.round,
    matchday: parseMatchday(raw.league.round),
    kickoff_at: raw.fixture.date,
    home: raw.teams.home.name,
    away: raw.teams.away.name,
    home_id: raw.teams.home.id,
    away_id: raw.teams.away.id,
    home_crest: raw.teams.home.logo,
    away_crest: raw.teams.away.logo,
    status: normalizeStatus(raw.fixture.status.short),
    result: deriveResult(raw),
  }
}
