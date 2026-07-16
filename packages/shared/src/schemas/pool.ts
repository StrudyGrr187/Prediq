import { z } from 'zod'
import { txSignatureSchema, walletAddressSchema } from './common'
import { payoutSplitsSchema } from './league'

/**
 * On-chain league state machine, mirrored from the Anchor program's
 * `LeagueState` enum. This is the CHAIN state (four values); the DB `status`
 * lifecycle (draft/open/live/settling/settled/cancelled) is a superset that
 * tracks off-chain phases too. Kept in sync with programs/league_pool/src/lib.rs.
 */
export const chainLeagueStateSchema = z.enum(['open', 'locked', 'settled', 'cancelled'])
export type ChainLeagueState = z.infer<typeof chainLeagueStateSchema>

/** USDC base units (6 decimals). Non-negative integer. */
export const usdcBaseUnitsSchema = z.number().int().min(0)

/**
 * A pool snapshot read from the on-chain League account, normalised for the UI
 * (PoolPanel / BuyInSheet). Amounts are USDC base units; render via formatUsdc.
 */
export const poolInfoSchema = z.object({
  onChainAddress: walletAddressSchema,
  mint: walletAddressSchema,
  buyIn: usdcBaseUnitsSchema,
  totalPool: usdcBaseUnitsSchema,
  memberCount: z.number().int().min(0),
  maxMembers: z.number().int().min(2),
  state: chainLeagueStateSchema,
  payoutSplits: payoutSplitsSchema,
})
export type PoolInfo = z.infer<typeof poolInfoSchema>

/**
 * A member's on-chain claim position, read from the Member PDA.
 * `claimableAmount` is set only for winners at settlement.
 */
export const memberClaimSchema = z.object({
  buyInPaid: usdcBaseUnitsSchema,
  claimableAmount: usdcBaseUnitsSchema,
  claimed: z.boolean(),
})
export type MemberClaim = z.infer<typeof memberClaimSchema>

/** Which claim flow the ClaimBanner renders. */
export const claimVariantSchema = z.enum(['win', 'refund'])
export type ClaimVariant = z.infer<typeof claimVariantSchema>

/**
 * Payload for the `confirm_paid_join` RPC: the join is only recorded in Postgres
 * AFTER the on-chain buy-in transfer is confirmed (no optimistic paid join).
 */
export const confirmPaidJoinInputSchema = z.object({
  league_id: z.uuid(),
  tx_signature: txSignatureSchema,
})
export type ConfirmPaidJoinInput = z.infer<typeof confirmPaidJoinInputSchema>

/** Payload for recording a settled claim (winnings or refund) after confirmation. */
export const recordClaimInputSchema = z.object({
  league_id: z.uuid(),
  tx_signature: txSignatureSchema,
})
export type RecordClaimInput = z.infer<typeof recordClaimInputSchema>

/**
 * Request body of the `settle-league` edge function. Only the league is named;
 * the winner ranking is derived server-side from the final `scores` table, never
 * trusted from the caller. Auth is a server-only secret in a header.
 */
export const settleLeagueRequestSchema = z.object({
  league_id: z.uuid(),
})
export type SettleLeagueRequest = z.infer<typeof settleLeagueRequestSchema>

/**
 * The winner ranking the settle-league function computes from `scores` and hands
 * to the on-chain `settle_league` instruction — wallet addresses, best first.
 */
export const settlementRankingSchema = z.object({
  league_id: z.uuid(),
  on_chain_address: walletAddressSchema,
  winners: z.array(walletAddressSchema).min(1).max(10),
})
export type SettlementRanking = z.infer<typeof settlementRankingSchema>
