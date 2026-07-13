import { z } from 'zod'

/**
 * A competition from the catalog table `competitions` — the single source for
 * the picker, the season mapping and the RPC whitelist.
 * - competition_id: API-Football league id (also the PK).
 * - season_api: the season string sent to API-Football (`?season=`), e.g. "2025".
 * - season_label: the human season shown in the UI, e.g. "2025/26".
 */
export const competitionSchema = z.object({
  competition_id: z.number().int(),
  name: z.string(),
  country: z.string(),
  logo_url: z.string().nullable(),
  season_api: z.string(),
  season_label: z.string(),
  is_active: z.boolean(),
})
export type Competition = z.infer<typeof competitionSchema>

/** The competition slice embedded into a league read (PostgREST FK join). */
export const competitionEmbedSchema = z.object({
  competition_id: z.number().int(),
  name: z.string(),
  country: z.string(),
  logo_url: z.string().nullable(),
  season_label: z.string(),
})
export type CompetitionEmbed = z.infer<typeof competitionEmbedSchema>

/** Result of the `set_league_competition` RPC. */
export const setLeagueCompetitionResultSchema = z.object({
  competition_id: z.number().int(),
  season: z.string(),
})
export type SetLeagueCompetitionResult = z.infer<typeof setLeagueCompetitionResultSchema>

/**
 * Result of the `league_binding_status` RPC. Drives the detail-view rebind
 * control (has_predictions) and the matchday waiting state: a bound league with
 * `schedule_synced_at === null` means the schedule pull hasn't completed yet.
 */
export const leagueBindingStatusSchema = z.object({
  bound: z.boolean(),
  has_predictions: z.boolean(),
  schedule_synced_at: z.string().nullable(),
  results_synced_at: z.string().nullable(),
  has_error: z.boolean(),
})
export type LeagueBindingStatus = z.infer<typeof leagueBindingStatusSchema>
