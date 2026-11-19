import { z } from 'zod'
import { txSignatureSchema, walletAddressSchema } from './common'
import { payoutSplitsSchema } from './league'

// ------------------------------------------------------------ buy-in bounds
/**
 * Buy-in bounds, in USDC base units (6 decimals). A league is FREE at 0; a paid
 * league's buy-in must sit in [0,50 USDC .. 1000 USDC]. These bounds are the
 * single source for the wizard input, the Zod create schema and the co-sign
 * verification — never hard-code the numbers elsewhere.
 */
export const MIN_BUY_IN_BASE_UNITS = 500_000 // 0,50 USDC
export const MAX_BUY_IN_BASE_UNITS = 1_000_000_000 // 1000 USDC

/** Fixed payout tiers for paid leagues (50 / 30 / 20). Not user-editable yet. */
export const DEFAULT_PAYOUT_SPLITS = [5000, 3000, 2000] as const

/** Paid leagues need at least one member slot per payout tier (on-chain guard). */
export const MIN_PAID_MAX_MEMBERS = DEFAULT_PAYOUT_SPLITS.length

/** Join window (seconds) a freshly created paid league stays open on-chain. */
export const PAID_JOIN_WINDOW_SECONDS = 30 * 24 * 60 * 60 // 30 days

/** True when the amount is a valid paid buy-in (0 means "free", handled apart). */
export function isValidPaidBuyIn(baseUnits: number): boolean {
  return (
    Number.isInteger(baseUnits) &&
    baseUnits >= MIN_BUY_IN_BASE_UNITS &&
    baseUnits <= MAX_BUY_IN_BASE_UNITS
  )
}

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

// ---------------------------------------------- create-league co-sign flow
/**
 * Client → `cosign-create-league`: an unsigned (fee-payer = creator) serialized
 * `create_league` transaction. The edge function VERIFIES the instruction byte
 * for byte against the DB draft league, then adds the settlement-authority's
 * partial signature. `tx` is base64 of the serialized transaction.
 */
export const cosignCreateRequestSchema = z.object({
  league_id: z.uuid(),
  tx: z.string().min(1).max(4000),
})
export type CosignCreateRequest = z.infer<typeof cosignCreateRequestSchema>

/** `cosign-create-league` → client: the partially signed transaction (base64). */
export const cosignCreateResponseSchema = z.object({ tx: z.string().min(1) })
export type CosignCreateResponse = z.infer<typeof cosignCreateResponseSchema>

/**
 * Payload for `confirm_league_created` RPC: flips a paid league draft→open and
 * records its escrow address AFTER the on-chain create tx is confirmed. The
 * League PDA is deterministic from the league id, so the address is verifiable.
 */
export const confirmLeagueCreatedInputSchema = z.object({
  league_id: z.uuid(),
  on_chain_address: walletAddressSchema,
  tx_signature: txSignatureSchema,
})
export type ConfirmLeagueCreatedInput = z.infer<typeof confirmLeagueCreatedInputSchema>

/**
 * Client → `verify-paid-join`: after the buy-in tx confirms, the function reads
 * the on-chain Member PDA (existence + amount + owner) and only then records the
 * DB membership. Member-PDA existence is the hard gate, not tx parsing.
 */
export const verifyPaidJoinRequestSchema = z.object({
  league_id: z.uuid(),
  tx_signature: txSignatureSchema,
})
export type VerifyPaidJoinRequest = z.infer<typeof verifyPaidJoinRequestSchema>

/** Authority-only lifecycle actions the creator triggers via `league-lifecycle`. */
export const lifecycleActionSchema = z.enum(['lock', 'cancel'])
export type LifecycleAction = z.infer<typeof lifecycleActionSchema>

/** Client → `league-lifecycle`: lock (open→live) or cancel (open|live→cancelled). */
export const leagueLifecycleRequestSchema = z.object({
  league_id: z.uuid(),
  action: lifecycleActionSchema,
})
export type LeagueLifecycleRequest = z.infer<typeof leagueLifecycleRequestSchema>
