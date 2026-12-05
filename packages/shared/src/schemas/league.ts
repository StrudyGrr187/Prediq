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

/**
 * Scoring presets offered in the create-league wizard.
 * - classic: Kicktipp default (4/3/2).
 * - winner: "Nur Sieger" — every hit type scores the same, so only the tendency
 *   (who wins/draw) ever matters; exact score and goal difference give nothing extra.
 * - risk: "Risiko" — steep reward for nailing the exact result, little for tendency.
 * See DECISIONS.md (Phase 1) for the rationale.
 */
export const SCORING_PRESETS = {
  classic: { exact: 4, goal_diff: 3, tendency: 2 },
  winner: { exact: 2, goal_diff: 2, tendency: 2 },
  risk: { exact: 6, goal_diff: 2, tendency: 1 },
} as const satisfies Record<string, ScoringRuleset>

export type ScoringPresetKey = keyof typeof SCORING_PRESETS

/** German labels for each preset, plus the custom ("Anpassen") escape hatch. */
export const SCORING_PRESET_LABELS: Record<ScoringPresetKey | 'custom', string> = {
  classic: 'Klassisch',
  winner: 'Nur Sieger',
  risk: 'Risiko',
  custom: 'Anpassen',
}

/** Resolve which preset a ruleset matches, or 'custom' if none does. */
export function presetKeyFor(ruleset: ScoringRuleset): ScoringPresetKey | 'custom' {
  for (const key of Object.keys(SCORING_PRESETS) as ScoringPresetKey[]) {
    const p = SCORING_PRESETS[key]
    if (
      p.exact === ruleset.exact &&
      p.goal_diff === ruleset.goal_diff &&
      p.tendency === ruleset.tendency
    ) {
      return key
    }
  }
  return 'custom'
}

/** Human label for a ruleset, e.g. "Klassisch" or "Anpassen". */
export function presetLabelFor(ruleset: ScoringRuleset): string {
  return SCORING_PRESET_LABELS[presetKeyFor(ruleset)]
}

/**
 * Wizard input for creating a league. `buy_in_lamports` is 0 for a free league
 * (Phase 1 default) or a paid buy-in in USDC base units (Phase 3.1). Bounds +
 * the paid member-slot floor are enforced in @prediq/shared/schemas/pool and
 * re-checked at the co-sign boundary; the refinements here keep the wizard honest.
 */
export const createLeagueInputSchema = z
  .object({
    name: z.string().trim().min(3).max(64),
    description: z
      .string()
      .trim()
      .max(500)
      .transform((v) => (v.length === 0 ? null : v))
      .nullable()
      .default(null),
    sport: z.string().default('football'),
    // Competition + season are set together from the catalog (never free text):
    // the wizard's picker fills both, or leaves both null ("assign later").
    competition_id: z.number().int().nullable().default(null),
    season: z
      .string()
      .trim()
      .max(16)
      .transform((v) => (v.length === 0 ? null : v))
      .nullable()
      .default(null),
    max_members: z.number().int().min(2).max(500).default(50),
    scoring_ruleset: scoringRulesetSchema,
    // 0 = free. Paid must sit within the USDC bounds (checked below).
    buy_in_lamports: z.number().int().min(0).default(0),
    // Phase 7: matchday range (required for paid leagues) + discoverability.
    matchday_from: z.number().int().min(1).nullable().default(null),
    matchday_to: z.number().int().min(1).nullable().default(null),
    is_public: z.boolean().default(false),
  })
  .refine(
    (v) =>
      v.buy_in_lamports === 0 ||
      (v.buy_in_lamports >= 500_000 && v.buy_in_lamports <= 1_000_000_000),
    { path: ['buy_in_lamports'], message: 'Einsatz muss zwischen 0,50 und 1000 USDC liegen.' },
  )
  .refine((v) => v.buy_in_lamports === 0 || v.max_members >= 3, {
    path: ['max_members'],
    message: 'Bezahlte Ligen brauchen mindestens 3 Plätze.',
  })
  .refine((v) => (v.matchday_from === null) === (v.matchday_to === null), {
    path: ['matchday_to'],
    message: 'Bitte Start- und End-Spieltag wählen.',
  })
  .refine(
    (v) => v.matchday_from === null || v.matchday_to === null || v.matchday_to >= v.matchday_from,
    { path: ['matchday_to'], message: 'Der letzte Spieltag liegt vor dem ersten.' },
  )
  .refine((v) => v.buy_in_lamports === 0 || v.matchday_from !== null, {
    path: ['matchday_from'],
    message: 'Ligen mit Einsatz brauchen einen Zeitraum.',
  })

export type CreateLeagueInput = z.infer<typeof createLeagueInputSchema>

/** Limited, non-sensitive league preview returned by the `get_league_preview` RPC. */
export const leaguePreviewSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string().nullable(),
  sport: z.string(),
  season: z.string().nullable(),
  member_count: z.number().int(),
  max_members: z.number().int(),
  scoring_ruleset: scoringRulesetSchema,
  status: leagueStatusSchema,
  creator_username: z.string().nullable(),
  // Phase 3: buy-in (USDC base units, 6 decimals) + escrow address for paid leagues.
  buy_in_lamports: z.number().int().min(0).default(0),
  on_chain_address: walletAddressSchema.nullable().default(null),
  // Phase 7: ledger leagues (buy-in from the balance) + matchday range.
  custody: z.enum(['none', 'ledger', 'onchain']).default('none'),
  asset: z.string().nullable().default(null),
  competition_name: z.string().nullable().default(null),
  matchday_from: z.number().int().nullable().default(null),
  matchday_to: z.number().int().nullable().default(null),
  lock_at: z.string().nullable().default(null),
  join_open: z.boolean().default(true),
  pool: z.number().int().nullable().default(null),
})

export type LeaguePreview = z.infer<typeof leaguePreviewSchema>
