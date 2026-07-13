import { describe, expect, it } from 'vitest'
import {
  deriveResult,
  mapApiFixture,
  normalizeStatus,
  parseMatchday,
  type RawApiFixture,
} from '../../../../supabase/functions/_shared/api-football.ts'

function raw(overrides: Partial<RawApiFixture> = {}): RawApiFixture {
  return {
    fixture: { id: 1001, date: '2026-08-15T13:30:00+00:00', status: { short: 'NS' } },
    league: { id: 78, season: 2026, round: 'Regular Season - 24' },
    teams: {
      home: { id: 165, name: 'Borussia Dortmund', logo: 'https://x/165.png' },
      away: { id: 168, name: 'Bayer Leverkusen', logo: 'https://x/168.png' },
    },
    goals: { home: null, away: null },
    score: { fulltime: { home: null, away: null } },
    ...overrides,
  }
}

describe('normalizeStatus', () => {
  it.each([
    ['NS', 'scheduled'],
    ['TBD', 'scheduled'],
    ['1H', 'live'],
    ['HT', 'live'],
    ['FT', 'finished'],
    ['AET', 'finished'],
    ['PEN', 'finished'],
    ['PST', 'postponed'],
    ['CANC', 'cancelled'],
    ['ABD', 'cancelled'],
    ['WEIRD', 'scheduled'],
  ] as const)('%s -> %s', (short, expected) => {
    expect(normalizeStatus(short)).toBe(expected)
  })
})

describe('parseMatchday', () => {
  it.each([
    ['Regular Season - 24', 24],
    ['Regular Season - 1', 1],
    ['Group Stage - 3', 3],
    ['Quarter-finals', null],
    [null, null],
  ] as const)('%o -> %o', (round, expected) => {
    expect(parseMatchday(round)).toBe(expected)
  })
})

describe('deriveResult', () => {
  it('is null before kickoff', () => {
    expect(deriveResult(raw())).toBeNull()
  })

  it('uses the 90-minute score for a finished match', () => {
    const r = raw({
      fixture: { id: 1, date: 'x', status: { short: 'FT' } },
      goals: { home: 3, away: 1 },
      score: { fulltime: { home: 3, away: 1 } },
    })
    expect(deriveResult(r)).toEqual({ home: 3, away: 1 })
  })

  it('scores AET/PEN by regulation time, not the aggregate', () => {
    const r = raw({
      fixture: { id: 1, date: 'x', status: { short: 'AET' } },
      goals: { home: 3, away: 2 }, // includes extra-time goals
      score: { fulltime: { home: 2, away: 2 } }, // 90-minute draw
    })
    expect(deriveResult(r)).toEqual({ home: 2, away: 2 })
  })

  it('shows the running score while live', () => {
    const r = raw({
      fixture: { id: 1, date: 'x', status: { short: '2H' } },
      goals: { home: 1, away: 0 },
    })
    expect(deriveResult(r)).toEqual({ home: 1, away: 0 })
  })

  it('returns null for a finished match missing goal data', () => {
    const r = raw({ fixture: { id: 1, date: 'x', status: { short: 'FT' } } })
    expect(deriveResult(r)).toBeNull()
  })
})

describe('mapApiFixture', () => {
  it('maps a scheduled fixture to an upsert row', () => {
    expect(mapApiFixture(raw())).toEqual({
      external_id: 1001,
      competition_id: 78,
      season: '2026',
      round: 'Regular Season - 24',
      matchday: 24,
      kickoff_at: '2026-08-15T13:30:00+00:00',
      home: 'Borussia Dortmund',
      away: 'Bayer Leverkusen',
      home_id: 165,
      away_id: 168,
      home_crest: 'https://x/165.png',
      away_crest: 'https://x/168.png',
      status: 'scheduled',
      result: null,
    })
  })
})
