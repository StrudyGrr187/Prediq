import { describe, expect, it } from 'vitest'
import { computePayouts } from '../payouts'
import {
  chainLeagueStateSchema,
  confirmPaidJoinInputSchema,
  poolInfoSchema,
  settleLeagueRequestSchema,
} from '../schemas/pool'

describe('computePayouts', () => {
  it('splits an even pool exactly (50/30/20)', () => {
    expect(computePayouts(15_000_000, [5000, 3000, 2000])).toEqual([
      7_500_000, 4_500_000, 3_000_000,
    ])
  })

  it('sends the rounding remainder to rank 1 and sums to the whole pool', () => {
    // 3_000_003 base units, thirds → 1_000_001 each, remainder 0? Force a remainder:
    const total = 3_000_003
    const payouts = computePayouts(total, [3334, 3333, 3333])
    expect(payouts.reduce((a, b) => a + b, 0)).toBe(total)
    // Rank 1 gets at least as much as the others (holds the dust).
    expect(payouts[0]!).toBeGreaterThanOrEqual(payouts[1]!)
    expect(payouts[0]!).toBeGreaterThanOrEqual(payouts[2]!)
  })

  it('always sums to the pool for a range of odd pools', () => {
    const splits = [5000, 3000, 2000]
    for (const total of [1, 7, 999_999, 1_000_001, 33_333_337]) {
      expect(computePayouts(total, splits).reduce((a, b) => a + b, 0)).toBe(total)
    }
  })

  it('handles a single winner-take-all tier', () => {
    expect(computePayouts(9_999_999, [10000])).toEqual([9_999_999])
  })

  it('rejects a negative or non-integer pool', () => {
    expect(() => computePayouts(-1, [10000])).toThrow()
    expect(() => computePayouts(1.5, [10000])).toThrow()
  })
})

describe('pool schemas', () => {
  it('accepts the four on-chain states only', () => {
    expect(chainLeagueStateSchema.parse('open')).toBe('open')
    expect(() => chainLeagueStateSchema.parse('settling')).toThrow() // DB-only state
  })

  it('validates a pool snapshot', () => {
    const parsed = poolInfoSchema.parse({
      onChainAddress: 'AuyW4yHoXnjGPgfzF9pUSfFHeqoCDnxmN1cFbZNxtvAj',
      mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
      buyIn: 5_000_000,
      totalPool: 15_000_000,
      memberCount: 3,
      maxMembers: 50,
      state: 'open',
      payoutSplits: [5000, 3000, 2000],
    })
    expect(parsed.totalPool).toBe(15_000_000)
  })

  it('rejects splits that do not sum to 10000', () => {
    expect(() =>
      poolInfoSchema.parse({
        onChainAddress: 'AuyW4yHoXnjGPgfzF9pUSfFHeqoCDnxmN1cFbZNxtvAj',
        mint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
        buyIn: 5_000_000,
        totalPool: 15_000_000,
        memberCount: 3,
        maxMembers: 50,
        state: 'open',
        payoutSplits: [5000, 3000, 1000],
      }),
    ).toThrow()
  })

  it('requires a valid uuid + tx signature for confirm_paid_join', () => {
    expect(() =>
      confirmPaidJoinInputSchema.parse({ league_id: 'not-a-uuid', tx_signature: 'x' }),
    ).toThrow()
  })

  it('settle request only names the league (winners derived server-side)', () => {
    const parsed = settleLeagueRequestSchema.parse({
      league_id: '00000000-0000-4000-8000-000000000000',
    })
    expect(parsed.league_id).toBeDefined()
  })
})
