import { z } from 'zod'
import {
  fixtureSchema,
  upsertPredictionInputSchema,
  type UpsertPredictionInput,
} from '@prediq/shared'
import { supabase } from './supabase'

// ------------------------------------------------------------------ schemas

const memberUserSchema = z.object({
  id: z.uuid(),
  username: z.string().nullable(),
  wallet_address: z.string().nullable(),
})

/** A tip visible to the current user (own always; others only after kickoff). */
export const predictionRowSchema = z.object({
  user_id: z.uuid(),
  fixture_id: z.number().int(),
  predicted_home: z.number().int(),
  predicted_away: z.number().int(),
  locked_at: z.string().nullable(),
  user: memberUserSchema,
})
export type PredictionRow = z.infer<typeof predictionRowSchema>

/** A standings row joined with its user, for the leaderboard. */
export const scoreRowSchema = z.object({
  user_id: z.uuid(),
  points: z.number().int(),
  exact_hits: z.number().int(),
  goal_diff_hits: z.number().int(),
  tendency_hits: z.number().int(),
  predicted_count: z.number().int(),
  rank: z.number().int().nullable(),
  previous_rank: z.number().int().nullable(),
  user: memberUserSchema,
})
export type ScoreRow = z.infer<typeof scoreRowSchema>

// ------------------------------------------------------------------ errors

const PREDICTION_ERROR_COPY: Record<string, string> = {
  not_authenticated: 'Bitte zuerst dein Wallet verbinden.',
  not_member: 'Du bist nicht in dieser Liga.',
  league_not_bound: 'Diese Liga ist noch keinem Wettbewerb zugeordnet.',
  fixture_not_in_league: 'Dieses Spiel gehört nicht zur Liga.',
  locked: 'Zu spät — für dieses Spiel ist der Tipp geschlossen.',
  invalid_score: 'Ungültiges Ergebnis.',
}

export class PredictionError extends Error {
  readonly code: string
  constructor(code: string) {
    super(PREDICTION_ERROR_COPY[code] ?? 'Konnte nicht gespeichert werden.')
    this.name = 'PredictionError'
    this.code = code
  }
}

function toPredictionError(message: string | undefined): PredictionError {
  const code = (message ?? '').trim()
  return new PredictionError(code in PREDICTION_ERROR_COPY ? code : 'unknown')
}

function requireClient() {
  if (!supabase) throw new PredictionError('unknown')
  return supabase
}

// ------------------------------------------------------------------ reads

const FIXTURE_SELECT =
  'external_id, competition_id, season, round, matchday, kickoff_at, home, away, home_id, away_id, home_crest, away_crest, status, result'

/** All fixtures for a competition + season, ordered by kickoff. */
export async function fetchFixtures(competitionId: number, season: string) {
  const client = requireClient()
  const { data, error } = await client
    .from('fixtures')
    .select(FIXTURE_SELECT)
    .eq('competition_id', competitionId)
    .eq('season', season)
    .order('kickoff_at', { ascending: true })
  if (error) throw toPredictionError(error.message)
  return z.array(fixtureSchema).parse(data ?? [])
}

/** Every tip the current user may see for a league (RLS enforces visibility). */
export async function fetchPredictions(leagueId: string): Promise<PredictionRow[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('predictions')
    .select(
      'user_id, fixture_id, predicted_home, predicted_away, locked_at, user:users(id, username, wallet_address)',
    )
    .eq('league_id', leagueId)
  if (error) throw toPredictionError(error.message)
  return z.array(predictionRowSchema).parse(data ?? [])
}

/** Leaderboard standings for a league, joined with each user. */
export async function fetchScores(leagueId: string): Promise<ScoreRow[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('scores')
    .select(
      'user_id, points, exact_hits, goal_diff_hits, tendency_hits, predicted_count, rank, previous_rank, user:users(id, username, wallet_address)',
    )
    .eq('league_id', leagueId)
  if (error) throw toPredictionError(error.message)
  return z.array(scoreRowSchema).parse(data ?? [])
}

// ------------------------------------------------------------------ writes

/** Place or update a tip via the SECURITY DEFINER RPC (single write path). */
export async function upsertPrediction(input: UpsertPredictionInput): Promise<void> {
  const client = requireClient()
  const parsed = upsertPredictionInputSchema.parse(input)
  const { error } = await client.rpc('upsert_prediction', {
    p_league_id: parsed.league_id,
    p_fixture_id: parsed.fixture_id,
    p_home: parsed.predicted_home,
    p_away: parsed.predicted_away,
  })
  if (error) throw toPredictionError(error.message)
}
