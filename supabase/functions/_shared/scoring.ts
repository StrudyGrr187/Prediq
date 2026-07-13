// COPY of packages/shared/src/scoring.ts — Edge Functions cannot import
// workspace packages, so the money-critical scoring engine is duplicated here.
// This copy is dependency-free and pinned to the canonical version by
// packages/shared/src/__tests__/scoring-parity.test.ts. Change BOTH files
// together; the parity + matrix tests will fail if they drift.

export interface MatchScore {
  home: number
  away: number
}

export type HitType = 'exact' | 'goal_diff' | 'tendency' | 'none'
export type Outcome = 'home' | 'draw' | 'away'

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

export function classifyHit(prediction: MatchScore, actual: MatchScore): HitType {
  if (prediction.home === actual.home && prediction.away === actual.away) {
    return 'exact'
  }

  const predOutcome = outcomeOf(prediction)
  const actualOutcome = outcomeOf(actual)
  if (predOutcome !== actualOutcome) {
    return 'none'
  }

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

export function scorePrediction(
  prediction: MatchScore,
  actual: MatchScore,
  weights: ScoringWeights,
): { hit: HitType; points: number } {
  const hit = classifyHit(prediction, actual)
  return { hit, points: pointsForHit(hit, weights) }
}

export interface UserPrediction {
  fixtureId: number
  predicted: MatchScore
}

export interface UserScore {
  points: number
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
  predictedCount: number
}

const EMPTY_USER_SCORE: UserScore = {
  points: 0,
  exactHits: 0,
  goalDiffHits: 0,
  tendencyHits: 0,
  predictedCount: 0,
}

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

export interface RankableEntry {
  userId: string
  points: number
  exactHits: number
  goalDiffHits: number
  tendencyHits: number
  predictedCount: number
}

export type RankedEntry<T extends RankableEntry> = T & { rank: number }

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

function samePerformance(a: RankableEntry, b: RankableEntry): boolean {
  return (
    a.points === b.points &&
    a.exactHits === b.exactHits &&
    a.goalDiffHits === b.goalDiffHits &&
    a.tendencyHits === b.tendencyHits
  )
}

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

export type RankDirection = 'up' | 'down' | 'same' | 'new'

export function rankDelta(previousRank: number | null, rank: number): RankDirection {
  if (previousRank === null) return 'new'
  if (previousRank > rank) return 'up'
  if (previousRank < rank) return 'down'
  return 'same'
}
