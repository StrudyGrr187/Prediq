import { describe, expect, it } from 'vitest'
import {
  dashboardFeedItemSchema,
  recentActivityItemSchema,
  userStatsSchema,
} from '../schemas/stats'

describe('stats schemas', () => {
  it('parses user stats with number and string pool lamports', () => {
    const raw = {
      total_leagues: 2,
      active_leagues: 1,
      total_predictions: 10,
      exact_hits: 2,
      goal_diff_hits: 3,
      tendency_hits: 4,
      total_points: 25,
      best_rank: 1,
      total_pool_lamports: '5000000',
      open_predictions: 3,
    }
    const parsed = userStatsSchema.parse(raw)
    expect(parsed.total_pool_lamports).toBe(5000000)
    expect(parsed.best_rank).toBe(1)
  })

  it('parses dashboard feed items', () => {
    const raw = {
      fixture_id: 12345,
      competition_name: 'Bundesliga',
      competition_logo: 'https://example.com/logo.png',
      matchday: 5,
      round: 'Regular Season - 5',
      kickoff_at: '2026-10-30T18:30:00Z',
      status: 'scheduled',
      home: 'FC Bayern',
      away: 'Borussia Dortmund',
      home_crest: 'https://example.com/bayern.png',
      away_crest: 'https://example.com/bvb.png',
      league_id: '11111111-2222-4333-8444-555555555555',
      league_name: 'Büro-Tipprunde',
      predicted_home: 2,
      predicted_away: 1,
    }
    const parsed = dashboardFeedItemSchema.parse(raw)
    expect(parsed.fixture_id).toBe(12345)
    expect(parsed.predicted_home).toBe(2)
  })

  it('parses recent activity items', () => {
    const raw = {
      league_id: '11111111-2222-4333-8444-555555555555',
      league_name: 'Freunde',
      fixture_id: 999,
      kickoff_at: '2026-10-20T18:30:00Z',
      home: 'Real Madrid',
      away: 'Barcelona',
      status: 'finished',
      result: { home: 3, away: 1 },
      predicted_home: 2,
      predicted_away: 1,
      scoring_ruleset: { exact: 4, goal_diff: 3, tendency: 2 },
    }
    const parsed = recentActivityItemSchema.parse(raw)
    expect(parsed.result.home).toBe(3)
    expect(parsed.scoring_ruleset.exact).toBe(4)
  })
})
