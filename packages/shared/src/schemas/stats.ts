import { z } from 'zod'
import { scoringRulesetSchema } from './league'

export const userStatsSchema = z.object({
  total_leagues: z.number().int(),
  active_leagues: z.number().int(),
  total_predictions: z.number().int(),
  exact_hits: z.number().int(),
  goal_diff_hits: z.number().int(),
  tendency_hits: z.number().int(),
  total_points: z.number().int(),
  best_rank: z.number().int().nullable(),
  total_pool_lamports: z.union([z.number(), z.string().transform((v) => Number(v))]),
  open_predictions: z.number().int(),
})

export type UserStats = z.infer<typeof userStatsSchema>

export const dashboardFeedItemSchema = z.object({
  fixture_id: z.number().int(),
  competition_name: z.string().nullable().optional(),
  competition_logo: z.string().nullable().optional(),
  matchday: z.number().int().nullable().optional(),
  round: z.string().nullable().optional(),
  kickoff_at: z.string(),
  status: z.string(),
  home: z.string(),
  away: z.string(),
  home_crest: z.string().nullable().optional(),
  away_crest: z.string().nullable().optional(),
  league_id: z.string().uuid(),
  league_name: z.string(),
  predicted_home: z.number().int().nullable().optional(),
  predicted_away: z.number().int().nullable().optional(),
})

export type DashboardFeedItem = z.infer<typeof dashboardFeedItemSchema>

export const recentActivityItemSchema = z.object({
  league_id: z.string().uuid(),
  league_name: z.string(),
  fixture_id: z.number().int(),
  kickoff_at: z.string(),
  home: z.string(),
  away: z.string(),
  home_crest: z.string().nullable().optional(),
  away_crest: z.string().nullable().optional(),
  status: z.string(),
  result: z.object({ home: z.number().int(), away: z.number().int() }),
  predicted_home: z.number().int(),
  predicted_away: z.number().int(),
  scoring_ruleset: scoringRulesetSchema,
})

export type RecentActivityItem = z.infer<typeof recentActivityItemSchema>
