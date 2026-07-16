/**
 * Payout math — the OFF-CHAIN mirror of the on-chain `settle_league` computation
 * (programs/league_pool/src/lib.rs). Used by the UI (PoolPanel) to show each
 * tier's live prize. MUST stay byte-for-byte compatible with the program:
 *   share_i = floor(total_pool × split_i / 10000)
 *   the rounding remainder (total_pool − Σ shares) is added to rank 1.
 * A test pins `sum(payouts) === total_pool` for odd pools.
 */

const TOTAL_BPS = 10_000

/**
 * @param totalPool prize pool in USDC base units (integer).
 * @param splitsBps payout tiers in basis points, summing to 10000.
 * @returns per-tier payout in base units; sums exactly to totalPool.
 */
export function computePayouts(totalPool: number, splitsBps: number[]): number[] {
  if (!Number.isInteger(totalPool) || totalPool < 0) {
    throw new Error('computePayouts: totalPool must be a non-negative integer')
  }
  if (splitsBps.length === 0) return []

  const total = BigInt(totalPool)
  const amounts: bigint[] = []
  let distributed = 0n
  for (const bps of splitsBps) {
    const share = (total * BigInt(bps)) / BigInt(TOTAL_BPS)
    amounts.push(share)
    distributed += share
  }
  // Deterministic remainder handling: rounding dust goes to rank 1.
  amounts[0] = (amounts[0] ?? 0n) + (total - distributed)
  return amounts.map((a) => Number(a))
}
