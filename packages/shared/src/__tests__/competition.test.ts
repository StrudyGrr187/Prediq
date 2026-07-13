import { describe, expect, it } from 'vitest'
import {
  competitionSchema,
  createLeagueInputSchema,
  leagueBindingStatusSchema,
  setLeagueCompetitionResultSchema,
} from '../index'

describe('competitionSchema', () => {
  it('parses a catalog row with a logo', () => {
    const row = competitionSchema.parse({
      competition_id: 78,
      name: 'Bundesliga',
      country: 'Deutschland',
      logo_url: 'https://media.api-sports.io/football/leagues/78.png',
      season_api: '2025',
      season_label: '2025/26',
      is_active: true,
    })
    expect(row.competition_id).toBe(78)
    expect(row.season_label).toBe('2025/26')
  })

  it('allows a null logo (fallback monogram)', () => {
    const row = competitionSchema.parse({
      competition_id: 2,
      name: 'Champions League',
      country: 'Europa',
      logo_url: null,
      season_api: '2025',
      season_label: '2025/26',
      is_active: true,
    })
    expect(row.logo_url).toBeNull()
  })
})

describe('createLeagueInputSchema', () => {
  it('defaults competition_id to null when omitted (assign later)', () => {
    const input = createLeagueInputSchema.parse({
      name: 'Büro-Liga',
      scoring_ruleset: { exact: 4, goal_diff: 3, tendency: 2 },
    })
    expect(input.competition_id).toBeNull()
    expect(input.season).toBeNull()
  })

  it('keeps a provided competition_id', () => {
    const input = createLeagueInputSchema.parse({
      name: 'Bundesliga-Liga',
      competition_id: 78,
      season: '2025',
      scoring_ruleset: { exact: 4, goal_diff: 3, tendency: 2 },
    })
    expect(input.competition_id).toBe(78)
    expect(input.season).toBe('2025')
  })
})

describe('rpc result schemas', () => {
  it('parses set_league_competition result', () => {
    const res = setLeagueCompetitionResultSchema.parse({ competition_id: 39, season: '2025' })
    expect(res.season).toBe('2025')
  })

  it('parses a pending (unsynced) binding status', () => {
    const status = leagueBindingStatusSchema.parse({
      bound: true,
      has_predictions: false,
      schedule_synced_at: null,
      results_synced_at: null,
      has_error: false,
    })
    expect(status.bound).toBe(true)
    expect(status.schedule_synced_at).toBeNull()
  })

  it('parses an unbound status', () => {
    const status = leagueBindingStatusSchema.parse({
      bound: false,
      has_predictions: false,
      schedule_synced_at: null,
      results_synced_at: null,
      has_error: false,
    })
    expect(status.bound).toBe(false)
  })
})
