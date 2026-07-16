/**
 * USDC formatting — single source for turning on-chain base units into UI copy.
 *
 * USDC has 6 decimals. Amounts in this project (leagues.buy_in_lamports, the
 * on-chain vault/pool) are ALWAYS stored and passed around as base units, never
 * as a decimal USDC value. This function is the only sanctioned way to render
 * them for humans (de-DE): whole amounts show no decimals ("5 USDC"), fractional
 * amounts show exactly two ("22,50 USDC"). Never leak base units into the UI.
 */

const BASE_UNITS_PER_USDC = 1_000_000n
/** Base units per 1/100 USDC (one cent) — 10^4. */
const BASE_UNITS_PER_CENT = 10_000n

const groupFormatter = new Intl.NumberFormat('de-DE')

/**
 * Format USDC base units as a German USDC string.
 * @param baseUnits integer base units (6 decimals). number, bigint or numeric string.
 * @example formatUsdc(5_000_000) // "5 USDC"
 * @example formatUsdc(22_500_000) // "22,50 USDC"
 */
export function formatUsdc(baseUnits: number | bigint | string): string {
  const units = toBigInt(baseUnits)
  const negative = units < 0n
  const abs = negative ? -units : units

  // Round to the nearest cent (half-up) working entirely in integers.
  const cents = (abs + BASE_UNITS_PER_CENT / 2n) / BASE_UNITS_PER_CENT
  const whole = cents / 100n
  const remainderCents = cents % 100n

  const sign = negative ? '-' : ''
  const wholeStr = groupFormatter.format(whole)
  if (remainderCents === 0n) return `${sign}${wholeStr} USDC`
  return `${sign}${wholeStr},${remainderCents.toString().padStart(2, '0')} USDC`
}

/**
 * The bare numeric value (no "USDC" suffix) for use in large mono displays where
 * the unit is shown separately. Same rounding rules as {@link formatUsdc}.
 */
export function formatUsdcAmount(baseUnits: number | bigint | string): string {
  return formatUsdc(baseUnits).replace(' USDC', '')
}

/** Convert a whole/decimal USDC value to base units (for buy-in inputs). */
export function usdcToBaseUnits(usdc: number): number {
  return Math.round(usdc * Number(BASE_UNITS_PER_USDC))
}

function toBigInt(value: number | bigint | string): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!/^-?\d+$/.test(trimmed)) {
      throw new Error(`formatUsdc: expected an integer base-unit string, got "${value}"`)
    }
    return BigInt(trimmed)
  }
  if (!Number.isFinite(value)) throw new Error('formatUsdc: non-finite number')
  return BigInt(Math.round(value))
}
