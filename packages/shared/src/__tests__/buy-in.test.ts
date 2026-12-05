import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PAYOUT_SPLITS,
  isValidPaidBuyIn,
  MAX_BUY_IN_BASE_UNITS,
  MIN_BUY_IN_BASE_UNITS,
} from '../schemas/pool'
import { createLeagueInputSchema, SCORING_PRESETS } from '../schemas/league'

describe('buy-in bounds', () => {
  it('0 is not a "paid" buy-in (free is handled apart)', () => {
    expect(isValidPaidBuyIn(0)).toBe(false)
  })

  it('accepts the min and max bounds', () => {
    expect(isValidPaidBuyIn(MIN_BUY_IN_BASE_UNITS)).toBe(true)
    expect(isValidPaidBuyIn(MAX_BUY_IN_BASE_UNITS)).toBe(true)
  })

  it('rejects below min and above max', () => {
    expect(isValidPaidBuyIn(MIN_BUY_IN_BASE_UNITS - 1)).toBe(false)
    expect(isValidPaidBuyIn(MAX_BUY_IN_BASE_UNITS + 1)).toBe(false)
  })

  it('rejects non-integers', () => {
    expect(isValidPaidBuyIn(500_000.5)).toBe(false)
  })

  it('default payout splits sum to 10000', () => {
    expect(DEFAULT_PAYOUT_SPLITS.reduce((a, b) => a + b, 0)).toBe(10_000)
  })
})

describe('createLeagueInputSchema (paid)', () => {
  const base = {
    name: 'Test-Liga',
    scoring_ruleset: SCORING_PRESETS.classic,
  }

  it('defaults to a free league (buy_in 0)', () => {
    const parsed = createLeagueInputSchema.parse(base)
    expect(parsed.buy_in_lamports).toBe(0)
    expect(parsed.max_members).toBe(50)
  })

  const range = { matchday_from: 3, matchday_to: 5 }

  it('accepts a valid paid buy-in with >=3 slots and a matchday range', () => {
    const parsed = createLeagueInputSchema.parse({
      ...base,
      ...range,
      buy_in_lamports: 5_000_000,
      max_members: 10,
    })
    expect(parsed.buy_in_lamports).toBe(5_000_000)
    expect(parsed.matchday_from).toBe(3)
    expect(parsed.is_public).toBe(false)
  })

  it('rejects a paid league without a matchday range', () => {
    expect(() =>
      createLeagueInputSchema.parse({ ...base, buy_in_lamports: 5_000_000, max_members: 10 }),
    ).toThrow()
  })

  it('rejects a half-open or inverted range', () => {
    expect(() => createLeagueInputSchema.parse({ ...base, matchday_from: 3 })).toThrow()
    expect(() =>
      createLeagueInputSchema.parse({ ...base, matchday_from: 5, matchday_to: 3 }),
    ).toThrow()
  })

  it('allows a free league with an optional range', () => {
    const parsed = createLeagueInputSchema.parse({ ...base, ...range })
    expect(parsed.matchday_to).toBe(5)
  })

  it('rejects a paid buy-in below the min', () => {
    expect(() =>
      createLeagueInputSchema.parse({ ...base, ...range, buy_in_lamports: 1000, max_members: 10 }),
    ).toThrow()
  })

  it('rejects a paid buy-in above the max', () => {
    expect(() =>
      createLeagueInputSchema.parse({
        ...base,
        ...range,
        buy_in_lamports: MAX_BUY_IN_BASE_UNITS + 1,
        max_members: 10,
      }),
    ).toThrow()
  })

  it('rejects a paid league with fewer slots than payout tiers', () => {
    expect(() =>
      createLeagueInputSchema.parse({
        ...base,
        ...range,
        buy_in_lamports: 5_000_000,
        max_members: 2,
      }),
    ).toThrow()
  })

  it('allows a free league with only 2 slots', () => {
    const parsed = createLeagueInputSchema.parse({ ...base, buy_in_lamports: 0, max_members: 2 })
    expect(parsed.max_members).toBe(2)
  })
})
