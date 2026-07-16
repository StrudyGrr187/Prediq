import { describe, expect, it } from 'vitest'
import { formatUsdc, formatUsdcAmount, usdcToBaseUnits } from '../usdc'

describe('formatUsdc', () => {
  it('renders whole amounts without decimals', () => {
    expect(formatUsdc(5_000_000)).toBe('5 USDC')
    expect(formatUsdc(0)).toBe('0 USDC')
    expect(formatUsdc(40_000_000)).toBe('40 USDC')
  })

  it('renders fractional amounts with exactly two decimals (de-DE comma)', () => {
    expect(formatUsdc(22_500_000)).toBe('22,50 USDC')
    expect(formatUsdc(1_050_000)).toBe('1,05 USDC')
    expect(formatUsdc(500_000)).toBe('0,50 USDC')
  })

  it('groups thousands the German way', () => {
    expect(formatUsdc(1_234_000_000)).toBe('1.234 USDC')
    expect(formatUsdc(1_234_560_000)).toBe('1.234,56 USDC')
  })

  it('rounds to the nearest cent (half up)', () => {
    // 22.499something → 22,50 ; 22.494 → 22,49
    expect(formatUsdc(22_495_000)).toBe('22,50 USDC')
    expect(formatUsdc(22_494_000)).toBe('22,49 USDC')
    // Sub-cent dust rounds away entirely.
    expect(formatUsdc(4_999)).toBe('0 USDC')
    expect(formatUsdc(5_000)).toBe('0,01 USDC')
  })

  it('accepts bigint and numeric strings (never leaks base units)', () => {
    expect(formatUsdc(22_500_000n)).toBe('22,50 USDC')
    expect(formatUsdc('7500000')).toBe('7,50 USDC')
    expect(formatUsdc(9_000_000_000_000n)).toBe('9.000.000 USDC')
  })

  it('handles negatives (refund deltas)', () => {
    expect(formatUsdc(-5_000_000)).toBe('-5 USDC')
    expect(formatUsdc(-2_500_000)).toBe('-2,50 USDC')
  })

  it('rejects non-integer base-unit strings', () => {
    expect(() => formatUsdc('5.5')).toThrow()
    expect(() => formatUsdc('abc')).toThrow()
  })
})

describe('formatUsdcAmount', () => {
  it('drops the unit suffix for large mono displays', () => {
    expect(formatUsdcAmount(22_500_000)).toBe('22,50')
    expect(formatUsdcAmount(5_000_000)).toBe('5')
  })
})

describe('usdcToBaseUnits', () => {
  it('converts a decimal USDC value to base units', () => {
    expect(usdcToBaseUnits(5)).toBe(5_000_000)
    expect(usdcToBaseUnits(22.5)).toBe(22_500_000)
    expect(usdcToBaseUnits(0.01)).toBe(10_000)
  })
})
