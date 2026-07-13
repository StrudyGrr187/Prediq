import { describe, expect, it } from 'vitest'
import {
  aggregateUserScore,
  assignRanks,
  classifyHit,
  compareForRank,
  outcomeOf,
  pointsForHit,
  rankDelta,
  scorePrediction,
  type MatchScore,
  type RankableEntry,
  type ScoringWeights,
  type UserPrediction,
} from '../scoring'

const KICKTIPP: ScoringWeights = { exact: 4, goal_diff: 3, tendency: 2 }

const s = (home: number, away: number): MatchScore => ({ home, away })

describe('outcomeOf', () => {
  it.each([
    [s(2, 1), 'home'],
    [s(0, 3), 'away'],
    [s(1, 1), 'draw'],
    [s(0, 0), 'draw'],
  ] as const)('%o -> %s', (score, expected) => {
    expect(outcomeOf(score)).toBe(expected)
  })
})

describe('classifyHit — mandatory Kicktipp matrix', () => {
  it.each([
    ['exact win', s(2, 1), s(2, 1), 'exact'],
    ['exact draw', s(0, 0), s(0, 0), 'exact'],
    ['goal diff (non-draw)', s(3, 1), s(2, 0), 'goal_diff'],
    ['wrong draw scoreline is tendency, NOT goal_diff', s(1, 1), s(2, 2), 'tendency'],
    ['opposite outcome scores nothing', s(2, 0), s(0, 2), 'none'],
    ['guessed win, was draw scores nothing', s(2, 1), s(1, 1), 'none'],
  ] as const)('%s', (_label, prediction, actual, expected) => {
    expect(classifyHit(prediction, actual)).toBe(expected)
  })

  it('same outcome + same non-zero diff but not exact is goal_diff', () => {
    expect(classifyHit(s(0, 1), s(1, 2))).toBe('goal_diff')
  })

  it('same outcome but different diff is tendency', () => {
    expect(classifyHit(s(3, 0), s(1, 0))).toBe('tendency')
  })

  it('draw guessed as draw (different score) is tendency', () => {
    expect(classifyHit(s(2, 2), s(0, 0))).toBe('tendency')
  })
})

describe('pointsForHit', () => {
  it.each([
    ['exact', 4],
    ['goal_diff', 3],
    ['tendency', 2],
    ['none', 0],
  ] as const)('%s -> %i', (hit, expected) => {
    expect(pointsForHit(hit, KICKTIPP)).toBe(expected)
  })
})

describe('scorePrediction', () => {
  it('returns hit + points together', () => {
    expect(scorePrediction(s(3, 1), s(2, 0), KICKTIPP)).toEqual({ hit: 'goal_diff', points: 3 })
    expect(scorePrediction(s(2, 1), s(2, 1), KICKTIPP)).toEqual({ hit: 'exact', points: 4 })
    expect(scorePrediction(s(2, 0), s(0, 2), KICKTIPP)).toEqual({ hit: 'none', points: 0 })
  })

  it('honours custom weights (e.g. Risiko 6/2/1)', () => {
    const risk: ScoringWeights = { exact: 6, goal_diff: 2, tendency: 1 }
    expect(scorePrediction(s(2, 1), s(2, 1), risk).points).toBe(6)
    expect(scorePrediction(s(3, 1), s(2, 0), risk).points).toBe(2)
    expect(scorePrediction(s(2, 1), s(3, 1), risk).points).toBe(1)
  })
})

describe('aggregateUserScore', () => {
  const results = new Map<number, MatchScore>([
    [1, s(2, 1)],
    [2, s(2, 0)],
    [3, s(2, 2)],
    [4, s(0, 0)],
    [5, s(0, 2)],
  ])

  it('sums the cascade and counts hit types', () => {
    const predictions: UserPrediction[] = [
      { fixtureId: 1, predicted: s(2, 1) }, // exact  -> 4
      { fixtureId: 2, predicted: s(3, 1) }, // diff   -> 3
      { fixtureId: 3, predicted: s(1, 1) }, // tendency -> 2
      { fixtureId: 4, predicted: s(0, 0) }, // exact  -> 4
      { fixtureId: 5, predicted: s(2, 0) }, // none   -> 0
    ]
    expect(aggregateUserScore(predictions, results, KICKTIPP)).toEqual({
      points: 13,
      exactHits: 2,
      goalDiffHits: 1,
      tendencyHits: 1,
      predictedCount: 5,
    })
  })

  it('ignores fixtures without a result but still counts placed+scored tips', () => {
    const predictions: UserPrediction[] = [
      { fixtureId: 1, predicted: s(2, 1) }, // scored
      { fixtureId: 99, predicted: s(1, 0) }, // no result yet -> ignored
    ]
    const score = aggregateUserScore(predictions, results, KICKTIPP)
    expect(score.predictedCount).toBe(1)
    expect(score.points).toBe(4)
  })

  it('a user with no tips scores nothing and did not participate', () => {
    expect(aggregateUserScore([], results, KICKTIPP)).toEqual({
      points: 0,
      exactHits: 0,
      goalDiffHits: 0,
      tendencyHits: 0,
      predictedCount: 0,
    })
  })

  it('is idempotent — recomputing yields the same result', () => {
    const predictions: UserPrediction[] = [{ fixtureId: 1, predicted: s(2, 1) }]
    const a = aggregateUserScore(predictions, results, KICKTIPP)
    const b = aggregateUserScore(predictions, results, KICKTIPP)
    expect(a).toEqual(b)
  })
})

describe('assignRanks', () => {
  const entry = (
    userId: string,
    points: number,
    exactHits = 0,
    goalDiffHits = 0,
    tendencyHits = 0,
    predictedCount = 0,
  ): RankableEntry => ({ userId, points, exactHits, goalDiffHits, tendencyHits, predictedCount })

  it('handles an empty board', () => {
    expect(assignRanks([])).toEqual([])
  })

  it('assigns standard competition ranks with shared ties (1, 2, 2, 4)', () => {
    const ranked = assignRanks([
      entry('a', 10, 2),
      entry('b', 8, 1),
      entry('c', 8, 1),
      entry('d', 5),
    ])
    expect(ranked.map((e) => [e.userId, e.rank])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 2],
      ['d', 4],
    ])
  })

  it('breaks equal points by exact, then goal-diff, then tendency hits', () => {
    const ranked = assignRanks([entry('low-hits', 12, 8, 8, 8), entry('most-exact', 12, 12, 8)])
    expect(ranked.map((e) => e.userId)).toEqual(['most-exact', 'low-hits'])
    expect(ranked.map((e) => e.rank)).toEqual([1, 2])
  })

  it('a non-participant (0 tips) never outranks a participant on equal performance', () => {
    const ranked = assignRanks([entry('idle', 0, 0, 0, 0, 0), entry('tried', 0, 0, 0, 0, 3)])
    expect(ranked.map((e) => e.userId)).toEqual(['tried', 'idle'])
    // same performance -> shared rank, order only differs by participation
    expect(ranked.map((e) => e.rank)).toEqual([1, 1])
  })

  it('falls back to userId for a fully deterministic order', () => {
    const ranked = assignRanks([entry('z', 5), entry('a', 5)])
    expect(ranked.map((e) => e.userId)).toEqual(['a', 'z'])
  })
})

describe('compareForRank', () => {
  it('is symmetric in sign for a decisive key', () => {
    const a: RankableEntry = {
      userId: 'a',
      points: 10,
      exactHits: 0,
      goalDiffHits: 0,
      tendencyHits: 0,
      predictedCount: 0,
    }
    const b: RankableEntry = {
      userId: 'b',
      points: 5,
      exactHits: 0,
      goalDiffHits: 0,
      tendencyHits: 0,
      predictedCount: 0,
    }
    expect(compareForRank(a, b)).toBeLessThan(0)
    expect(compareForRank(b, a)).toBeGreaterThan(0)
  })

  it('returns 0 for identical entries', () => {
    const a: RankableEntry = {
      userId: 'x',
      points: 3,
      exactHits: 1,
      goalDiffHits: 1,
      tendencyHits: 1,
      predictedCount: 1,
    }
    expect(compareForRank(a, { ...a })).toBe(0)
  })
})

describe('rankDelta', () => {
  it.each([
    [null, 3, 'new'],
    [5, 3, 'up'],
    [2, 4, 'down'],
    [3, 3, 'same'],
  ] as const)('previous %o -> rank %i = %s', (previous, rank, expected) => {
    expect(rankDelta(previous, rank)).toBe(expected)
  })
})
