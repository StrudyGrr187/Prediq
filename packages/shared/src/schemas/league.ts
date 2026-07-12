import { z } from 'zod'
import { walletAddressSchema } from './common'

export const leagueStatusSchema = z.enum([
  'draft',
  'open',
  'live',
  'settling',
  'settled',
  'cancelled',
])

/** Kicktipp default: exact result 4, goal difference 3, tendency 2 */
export const scoringRulesetSchema = z.object({
  exact: z.number().int().min(0).max(20).default(4),
  goal_diff: z.number().int().min(0).max(20).default(3),
  tendency: z.number().int().min(0).max(20).default(2),
})

/** Payout splits in basis points; must sum to exactly 10000 */
export const payoutSplitsSchema = z
  .array(z.number().int().positive())
  .min(1)
  .max(10)
  .refine((splits) => splits.reduce((a, b) => a + b, 0) === 10_000, {
    message: 'Payout splits must sum to 10000 basis points',
  })

export const leagueSchema = z.object({
  id: z.uuid(),
  on_chain_address: walletAddressSchema.nullable(),
  creator_id: z.uuid(),
  name: z.string().min(3).max(64),
  description: z.string().max(500).nullable(),
  sport: z.string(),
  competition_id: z.number().int().nullable(),
  season: z.string().nullable(),
  buy_in_lamports: z.number().int().min(0),
  max_members: z.number().int().min(2).max(500),
  scoring_ruleset: scoringRulesetSchema,
  payout_splits: payoutSplitsSchema,
  status: leagueStatusSchema,
  invite_code: z.string(),
  is_public: z.boolean(),
  created_at: z.string(),
})

export type League = z.infer<typeof leagueSchema>
export type LeagueStatus = z.infer<typeof leagueStatusSchema>
export type ScoringRuleset = z.infer<typeof scoringRulesetSchema>
