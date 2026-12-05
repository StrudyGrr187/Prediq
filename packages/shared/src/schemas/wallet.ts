import { z } from 'zod'

/**
 * Phase 7 — hybrid wallet. Zod schemas for every RPC boundary the web app reads
 * (docs/HYBRID-WALLET.md). Amounts are ALWAYS integer base units (6 decimals);
 * render them with formatUsdc, parse user input with parseAmountInput.
 */

const ts = z.string()
const baseUnits = z.number().int()

export const custodySchema = z.enum(['none', 'ledger', 'onchain'])
export type Custody = z.infer<typeof custodySchema>

// ---------------------------------------------------------------- identity
export const myProfileSchema = z.object({
  id: z.uuid(),
  wallet_address: z.string().nullable(),
  username: z.string().nullable(),
  email: z.string().nullable(),
  providers: z.array(z.string()).default([]),
  is_admin: z.boolean(),
  created_at: ts,
})
export type MyProfile = z.infer<typeof myProfileSchema>

// ---------------------------------------------------------------- config
export const publicConfigSchema = z
  .object({
    network: z.string().default('devnet'),
    default_asset: z.string().default('TUSDC'),
    paid_leagues_enabled: z.boolean().default(false),
    onchain_leagues_enabled: z.boolean().default(false),
    faucet_enabled: z.boolean().default(false),
    faucet_amount: baseUnits.default(0),
    faucet_cooldown_minutes: z.number().int().default(60),
    min_deposit: baseUnits.default(1_000_000),
    min_withdrawal: baseUnits.default(1_000_000),
    withdrawal_daily_limit: baseUnits.default(0),
    deposits_enabled: z.boolean().default(false),
    withdrawals_enabled: z.boolean().default(false),
    treasury_address: z.string().nullable().default(null),
  })
  .loose()
export type PublicConfig = z.infer<typeof publicConfigSchema>

// ---------------------------------------------------------------- wallet
export const depositStatusSchema = z.enum(['sweeping', 'credited', 'failed'])
export const withdrawalStatusSchema = z.enum([
  'held',
  'approved',
  'signed',
  'submitted',
  'settled',
  'failed',
  'rejected',
  'cancelled',
])
export type WithdrawalStatus = z.infer<typeof withdrawalStatusSchema>

export const walletSummarySchema = z.object({
  asset: z
    .object({
      code: z.string(),
      name: z.string(),
      mint: z.string().nullable(),
      decimals: z.number().int(),
      cluster: z.string().nullable(),
      is_test: z.boolean(),
    })
    .loose()
    .nullable(),
  balance: baseUnits,
  pending_withdrawals: baseUnits,
  in_leagues: baseUnits,
  frozen: z.boolean(),
  deposit_address: z
    .object({ address: z.string(), token_account: z.string(), last_scanned_at: ts.nullable() })
    .nullable(),
  faucet: z.object({
    enabled: z.boolean(),
    amount: baseUnits,
    next_claim_at: ts.nullable(),
  }),
  limits: z.object({
    min_deposit: baseUnits,
    min_withdrawal: baseUnits,
    daily_limit: baseUnits,
    daily_remaining: baseUnits,
  }),
  deposits: z.array(
    z.object({
      id: z.uuid(),
      amount: baseUnits,
      status: depositStatusSchema,
      signature: z.string().nullable(),
      created_at: ts,
    }),
  ),
  withdrawals: z.array(
    z.object({
      id: z.uuid(),
      amount: baseUnits,
      status: withdrawalStatusSchema,
      destination: z.string(),
      signature: z.string().nullable(),
      created_at: ts,
      settled_at: ts.nullable(),
    }),
  ),
})
export type WalletSummary = z.infer<typeof walletSummarySchema>

export const ledgerOperationSchema = z.enum([
  'faucet',
  'deposit',
  'withdrawal_hold',
  'withdrawal_complete',
  'withdrawal_reversal',
  'buy_in',
  'payout',
  'refund',
  'adjustment',
])
export type LedgerOperation = z.infer<typeof ledgerOperationSchema>

export const LEDGER_OPERATION_LABELS: Record<LedgerOperation, string> = {
  faucet: 'Test-Guthaben',
  deposit: 'Einzahlung',
  withdrawal_hold: 'Auszahlung',
  withdrawal_complete: 'Auszahlung abgeschlossen',
  withdrawal_reversal: 'Auszahlung zurückgebucht',
  buy_in: 'Einsatz',
  payout: 'Gewinn',
  refund: 'Rückzahlung',
  adjustment: 'Korrektur',
}

export const ledgerEntrySchema = z.object({
  id: z.number().int(),
  amount: baseUnits,
  balance_after: baseUnits,
  asset: z.string(),
  created_at: ts,
  operation: ledgerOperationSchema,
  league_id: z.uuid().nullable(),
  league_name: z.string().nullable(),
  withdrawal_id: z.string().nullable(),
  reason: z.string().nullable(),
})
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>

export const faucetResultSchema = z.object({
  transaction_id: z.number().int(),
  amount: baseUnits,
  balance: baseUnits,
})

export const withdrawalRequestSchema = z.object({
  amount: z.number().int().positive(),
  destination: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Ungültige Wallet-Adresse'),
})
export type WithdrawalRequest = z.infer<typeof withdrawalRequestSchema>

export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, string> = {
  held: 'Wartet auf Freigabe',
  approved: 'Freigegeben',
  signed: 'Wird gesendet',
  submitted: 'Unterwegs',
  settled: 'Ausgezahlt',
  failed: 'Fehlgeschlagen, zurückgebucht',
  rejected: 'Abgelehnt, zurückgebucht',
  cancelled: 'Storniert',
}

// ---------------------------------------------------------------- leagues
export const leagueMoneySchema = z.object({
  custody: custodySchema,
  asset: z.string().nullable(),
  buy_in: baseUnits,
  status: z.string(),
  pool: baseUnits,
  member_count: z.number().int(),
  payout_splits: z.array(z.number().int()),
  matchday_from: z.number().int().nullable(),
  matchday_to: z.number().int().nullable(),
  lock_at: ts.nullable(),
  locked_at: ts.nullable(),
  settled_at: ts.nullable(),
  scored_at: ts.nullable(),
  payouts: z.array(
    z.object({
      position: z.number().int(),
      user_id: z.uuid(),
      username: z.string().nullable(),
      amount: baseUnits,
      points: z.number().int(),
    }),
  ),
  refunded: z.boolean(),
})
export type LeagueMoney = z.infer<typeof leagueMoneySchema>

export const competitionMatchdaySchema = z.object({
  matchday: z.number().int(),
  first_kickoff: ts,
  last_kickoff: ts,
  fixtures: z.number().int(),
  started: z.boolean(),
  finished: z.boolean(),
})
export type CompetitionMatchday = z.infer<typeof competitionMatchdaySchema>

// ---------------------------------------------------------------- amounts
/**
 * Parses German amount input ("12,50", "12.5", "1.000") into base units.
 * Returns null for anything that is not a clean non-negative amount with at
 * most `decimals` fractional digits.
 */
export function parseAmountInput(input: string, decimals = 6): number | null {
  const raw = input.trim().replace(/\s/g, '')
  if (raw === '') return null
  let normalized = raw
  if (raw.includes(',')) normalized = raw.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) normalized = raw.replace(/\./g, '')
  const match = normalized.match(/^(\d+)(?:\.(\d+))?$/)
  if (!match) return null
  const whole = match[1] ?? '0'
  const frac = match[2] ?? ''
  if (frac.length > decimals) return null
  const value = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return Number(value)
}
