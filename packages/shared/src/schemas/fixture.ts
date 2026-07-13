import { z } from 'zod'

/**
 * Normalised fixture status. API-Football's many short codes are collapsed to
 * these five (see api-football mapping in the sync function):
 * - scheduled: not started yet
 * - live: in progress (any half / break)
 * - finished: played to a full-time result (incl. AET / PEN — we always score
 *   the 90-minute score)
 * - postponed / cancelled: not scored (see DECISIONS.md, Phase 2)
 */
export const fixtureStatusSchema = z.enum([
  'scheduled',
  'live',
  'finished',
  'postponed',
  'cancelled',
])
export type FixtureStatus = z.infer<typeof fixtureStatusSchema>

/** A full-time (90-minute) match score — the value we score against. */
export const matchScoreSchema = z.object({
  home: z.number().int().min(0).max(99),
  away: z.number().int().min(0).max(99),
})
export type MatchScoreValue = z.infer<typeof matchScoreSchema>

/** A fixture row as read by the web client (subset of the `fixtures` table). */
export const fixtureSchema = z.object({
  external_id: z.number().int(),
  competition_id: z.number().int(),
  season: z.string().nullable(),
  round: z.string().nullable(),
  matchday: z.number().int().nullable(),
  kickoff_at: z.string(),
  home: z.string(),
  away: z.string(),
  home_id: z.number().int().nullable(),
  away_id: z.number().int().nullable(),
  home_crest: z.string().nullable(),
  away_crest: z.string().nullable(),
  status: fixtureStatusSchema,
  result: matchScoreSchema.nullable(),
})
export type Fixture = z.infer<typeof fixtureSchema>

/** Whether tips are still open for a fixture (kickoff strictly in the future). */
export function isFixtureOpen(
  fixture: Pick<Fixture, 'kickoff_at' | 'status'>,
  now = Date.now(),
): boolean {
  return fixture.status === 'scheduled' && new Date(fixture.kickoff_at).getTime() > now
}
