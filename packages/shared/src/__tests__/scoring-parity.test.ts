// Pins the Edge Function's copy of the scoring engine to the canonical one.
// If the two implementations ever drift, this fails — protecting the money path.
import { describe, expect, it } from 'vitest'
import * as canonical from '../scoring'
import * as edge from '../../../../supabase/functions/_shared/scoring.ts'
import type { MatchScore, ScoringWeights } from '../scoring'

const WEIGHTS: ScoringWeights = { exact: 4, goal_diff: 3, tendency: 2 }

// Every distinct classify branch, plus 0:0 and a lopsided win.
const cases: [MatchScore, MatchScore][] = [
  [
    { home: 2, away: 1 },
    { home: 2, away: 1 },
  ],
  [
    { home: 3, away: 1 },
    { home: 2, away: 0 },
  ],
  [
    { home: 1, away: 1 },
    { home: 2, away: 2 },
  ],
  [
    { home: 0, away: 0 },
    { home: 0, away: 0 },
  ],
  [
    { home: 2, away: 0 },
    { home: 0, away: 2 },
  ],
  [
    { home: 2, away: 1 },
    { home: 1, away: 1 },
  ],
  [
    { home: 5, away: 0 },
    { home: 1, away: 0 },
  ],
]

describe('edge scoring copy matches canonical', () => {
  it('classifies + scores every case identically', () => {
    for (const [prediction, actual] of cases) {
      expect(edge.scorePrediction(prediction, actual, WEIGHTS)).toEqual(
        canonical.scorePrediction(prediction, actual, WEIGHTS),
      )
    }
  })

  it('aggregates + ranks identically', () => {
    const results = new Map<number, MatchScore>(cases.map(([, actual], i) => [i, actual]))
    const predictions = cases.map(([prediction], i) => ({ fixtureId: i, predicted: prediction }))

    expect(edge.aggregateUserScore(predictions, results, WEIGHTS)).toEqual(
      canonical.aggregateUserScore(predictions, results, WEIGHTS),
    )

    const board = [
      {
        userId: 'a',
        points: 10,
        exactHits: 2,
        goalDiffHits: 1,
        tendencyHits: 0,
        predictedCount: 5,
      },
      {
        userId: 'b',
        points: 10,
        exactHits: 2,
        goalDiffHits: 1,
        tendencyHits: 0,
        predictedCount: 4,
      },
      { userId: 'c', points: 4, exactHits: 1, goalDiffHits: 0, tendencyHits: 0, predictedCount: 3 },
    ]
    expect(edge.assignRanks(board)).toEqual(canonical.assignRanks(board))
  })
})
