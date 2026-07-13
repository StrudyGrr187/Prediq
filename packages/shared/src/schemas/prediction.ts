import { z } from 'zod'

export const predictionSchema = z.object({
  user_id: z.uuid(),
  league_id: z.uuid(),
  fixture_id: z.number().int(),
  predicted_home: z.number().int().min(0).max(99),
  predicted_away: z.number().int().min(0).max(99),
  locked_at: z.string().nullable(),
})

export type Prediction = z.infer<typeof predictionSchema>

/** Client input for placing/updating a tip via the `upsert_prediction` RPC. */
export const upsertPredictionInputSchema = z.object({
  league_id: z.uuid(),
  fixture_id: z.number().int(),
  predicted_home: z.number().int().min(0).max(99),
  predicted_away: z.number().int().min(0).max(99),
})
export type UpsertPredictionInput = z.infer<typeof upsertPredictionInputSchema>

/** A leaderboard standing row from the `scores` table. */
export const scoreSchema = z.object({
  league_id: z.uuid(),
  user_id: z.uuid(),
  points: z.number().int(),
  exact_hits: z.number().int(),
  goal_diff_hits: z.number().int(),
  tendency_hits: z.number().int(),
  predicted_count: z.number().int(),
  rank: z.number().int().nullable(),
  previous_rank: z.number().int().nullable(),
})
export type Score = z.infer<typeof scoreSchema>
