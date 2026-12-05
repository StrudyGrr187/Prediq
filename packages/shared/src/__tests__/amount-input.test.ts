import { describe, expect, it } from 'vitest'
import { formatUsdcAmount, parseAmountInput } from '../index'

describe('parseAmountInput', () => {
  it('parses German and dot decimals into base units', () => {
    expect(parseAmountInput('12,50')).toBe(12_500_000)
    expect(parseAmountInput('12.5')).toBe(12_500_000)
    expect(parseAmountInput('0,000001')).toBe(1)
    expect(parseAmountInput(' 7 ')).toBe(7_000_000)
  })

  it('treats dot groups as thousands separators', () => {
    expect(parseAmountInput('1.000')).toBe(1_000_000_000)
    expect(parseAmountInput('1.234,56')).toBe(1_234_560_000)
    expect(parseAmountInput('1 234,5')).toBe(1_234_500_000)
  })

  it('rejects anything ambiguous, negative or too precise', () => {
    for (const bad of ['', '  ', '-5', 'abc', '1,2,3', '1.2.3', '0,0000001', '1e3', ',5', '5,']) {
      expect(parseAmountInput(bad), bad).toBeNull()
    }
  })

  it('rejects values beyond the safe integer range', () => {
    expect(parseAmountInput('99999999999999')).toBeNull()
  })

  it('round-trips the formatted amount (the "Alles" button)', () => {
    for (const units of [0, 1_000_000, 12_340_000, 1_234_560_000, 999_990_000]) {
      expect(parseAmountInput(formatUsdcAmount(units))).toBe(units)
    }
  })

  it('honours a custom decimal count', () => {
    expect(parseAmountInput('1,5', 2)).toBe(150)
    expect(parseAmountInput('1,555', 2)).toBeNull()
  })
})
