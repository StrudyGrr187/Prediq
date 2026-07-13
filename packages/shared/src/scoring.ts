/**
 * Prediq scoring engine — pure, deterministic, side-effect free.
 *
 * This is the single source of truth for how tips turn into points. It is
 * copied verbatim (logic-wise) into `supabase/functions/_shared/scoring.ts`
 * for the scoring cron, because Supabase Edge Functions cannot import
 * workspace packages. When the cascade changes, change BOTH files — the test
 * matrix in `__tests__/scoring.test.ts` pins the canonical behaviour.
 *
 * Kicktipp cascade — only the single highest matching tier scores:
 *   1. exact      — both goals match exactly
 *   2. goal_diff  — same goal difference, but ONLY for non-draws (a draw always
 *                   has difference 0, so a wrongly-guessed draw must NOT earn
 *                   goal_diff and falls back to tendency)
 *   3. tendency   — same outcome (home / draw / away), otherwise 0 points
 */

/** A full-time (90-minute) match score. Used for both tips and results. */
export interface MatchScore {
  home: number
  away: number
}

/** The kind of hit a tip achieves against a result. */
export type HitType = 'exact' | 'goal_diff' | 'tendency' | 'none'

/** Match outcome — home win / draw / away win (1 / X / 2). */
export type Outcome = 'home' | 'draw' | 'away'

/** Points awarded per hit type. Mirrors `ScoringRuleset` in schemas/league. */
export interface ScoringWeights {
  exact: number
  goal_diff: number
  tendency: number
}

export function outcomeOf(score: MatchScore): Outcome {
  if (score.home > score.away) return 'home'
  if (score.home < score.away) return 'away'
  return 'draw'
}

/**
 * Classify a single tip against a result following the Kicktipp cascade.
 * Returns the highest tier that applies.
 */
export function classifyHit(prediction: MatchScore, actual: MatchScore): HitType {
  if (prediction.home === actual.home && prediction.away === actual.away) {
    return 'exact'
  }

  const predOutcome = outcomeOf(prediction)
  const actualOutcome = outcomeOf(actual)
  if (predOutcome !== actualOutcome) {
    return 'none'
  }

  // Same outcome. Goal difference only counts for decided matches — a draw's
  // difference is always 0, so a wrongly-guessed draw scoreline stays tendency.
  if (actualOutcome !== 'draw') {
    const predDiff = prediction.home - prediction.away
    const actualDiff = actual.home - actual.away
    if (predDiff === actualDiff) {
      return 'goal_diff'
    }
  }

  return 'tendency'
}

export function pointsForHit(hit: HitType, weights: ScoringWeights): number {
  switch (hit) {
    case 'exact':
      return weights.exact
    case 'goal_diff':
      return weights.goal_diff
    case 'tendency':
      return weights.tendency
    case 'none':
      return 0
  }
}

/** Classify and score a single tip in one step. */
export function scorePrediction(
  prediction: MatchScore,
  actual: MatchScore,
  weights: ScoringWeights,
): { hit: HitType; points: number } {
  const hit = classifyHit(prediction, actual)
  return { hit, points: pointsForHit(hit, weights) }
}

/** A tip a user placed for a fixture. */
export interface UserPrediction {
  fixtureId: number
  predicted: MatchScore
}

/** Aggregated standing for a single user across all scored fixtures. */
export interface UserScore {
  points: number
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
  /** How many *scored* fixtures the user actually submitted a tip for. */
  predictedCount: number
}

const EMPTY_USER_SCORE: UserScore = {
  points: 0,
  exactHits: 0,
  goalDiffHits: 0,
  tendencyHits: 0,
  predictedCount: 0,
}

/**
 * Recompute a user's full standing from scratch. Idempotent by construction:
 * given the same tips + results it always returns the same score, so the cron
 * can rebuild rather than accumulate. Fixtures without a result are ignored.
 */
export function aggregateUserScore(
  predictions: readonly UserPrediction[],
  results: ReadonlyMap<number, MatchScore>,
  weights: ScoringWeights,
): UserScore {
  const score: UserScore = { ...EMPTY_USER_SCORE }

  for (const prediction of predictions) {
    const actual = results.get(prediction.fixtureId)
    if (!actual) continue

    score.predictedCount += 1
    const { hit, points } = scorePrediction(prediction.predicted, actual, weights)
    score.points += points
    if (hit === 'exact') score.exactHits += 1
    else if (hit === 'goal_diff') score.goalDiffHits += 1
    else if (hit === 'tendency') score.tendencyHits += 1
  }

  return score
}

/** Minimal shape needed to rank a standings row. */
export interface RankableEntry {
  userId: string
  points: number
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
  predictedCount: number
}

export type RankedEntry<T extends RankableEntry> = T & { rank: number }

/**
 * Tiebreak comparison for display order (returns <0 if `a` ranks ahead of `b`):
 * points, then exact hits, then goal-diff hits, then tendency hits, then more
 * tips placed, then user id for a fully deterministic order.
 */
export function compareForRank(a: RankableEntry, b: RankableEntry): number {
  return (
    b.points - a.points ||
    b.exactHits - a.exactHits ||
    b.goalDiffHits - a.goalDiffHits ||
    b.tendencyHits - a.tendencyHits ||
    b.predictedCount - a.predictedCount ||
    (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
  )
}

/** Two entries share a rank only when equal on all performance keys. */
function samePerformance(a: RankableEntry, b: RankableEntry): boolean {
  return (
    a.points === b.points &&
    a.exactHits === b.exactHits &&
    a.goalDiffHits === b.goalDiffHits &&
    a.tendencyHits === b.tendencyHits
  )
}

/**
 * Assign standard competition ranks (1, 2, 2, 4). Entries equal on points and
 * all hit counts share a rank; display order is still fully deterministic.
 */
export function assignRanks<T extends RankableEntry>(entries: readonly T[]): RankedEntry<T>[] {
  const sorted = [...entries].sort(compareForRank)
  const ranked: RankedEntry<T>[] = []

  for (let i = 0; i < sorted.length; i++) {
    const entry = sorted[i]!
    const previous = ranked[i - 1]
    const rank = previous && samePerformance(entry, previous) ? previous.rank : i + 1
    ranked.push({ ...entry, rank })
  }

  return ranked
}

/** Direction a user moved since the previous scoring run — drives ▲ / ▼ / –. */
export type RankDirection = 'up' | 'down' | 'same' | 'new'

export function rankDelta(previousRank: number | null, rank: number): RankDirection {
  if (previousRank === null) return 'new'
  if (previousRank > rank) return 'up'
  if (previousRank < rank) return 'down'
  return 'same'
}
