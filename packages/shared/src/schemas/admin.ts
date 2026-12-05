import { z } from 'zod'
import { custodySchema, depositStatusSchema, withdrawalStatusSchema } from './wallet'

/** Phase 7 admin panel + monitoring — RPC boundaries (admin_* functions). */

const ts = z.string()
const n = z.number().int()

export const invariantsSchema = z
  .object({
    ok: z.boolean(),
    checked_at: ts,
    unbalanced_transactions: n,
    transactions_without_entries: n,
    balance_drift: n,
    negative_accounts: n,
    pending_mismatch: n,
    closed_pools_with_balance: n,
    pool_member_mismatch: n,
  })
  .loose()
export type Invariants = z.infer<typeof invariantsSchema>

export const jobHealthSchema = z.object({
  job: z.string(),
  last_ok: ts.nullable(),
  last_status: z.string().nullable(),
  last_error: z.string().nullable(),
  critical: z.boolean(),
  stale: z.boolean(),
})

export const liabilitiesSchema = z.object({
  asset: z.string(),
  user_balances: n,
  league_pools: n,
  pending_withdrawals: n,
  total_liabilities: n,
  deposited_net: n,
  faucet_issued: n,
  adjustments_net: n,
})
export type Liabilities = z.infer<typeof liabilitiesSchema>

export const systemHealthSchema = z.object({
  ok: z.boolean(),
  checked_at: ts,
  invariants: invariantsSchema,
  jobs: z.array(jobHealthSchema),
  stale_critical_jobs: n,
  stuck_withdrawals: n,
  stuck_deposits: n,
  withdrawals_waiting_approval: n,
  liabilities: liabilitiesSchema,
})
export type SystemHealth = z.infer<typeof systemHealthSchema>

export const adminOverviewSchema = z.object({
  health: systemHealthSchema,
  kpis: z.object({
    users: n,
    users_24h: n,
    leagues_open: n,
    leagues_live: n,
    leagues_settled: n,
    paid_leagues: n,
    predictions_24h: n,
    buy_in_volume_24h: n,
    deposits_24h: n,
    withdrawals_24h: n,
  }),
})
export type AdminOverview = z.infer<typeof adminOverviewSchema>

export const adminUserSchema = z.object({
  id: z.uuid(),
  username: z.string().nullable(),
  wallet_address: z.string().nullable(),
  email: z.string().nullable(),
  created_at: ts,
  frozen_at: ts.nullable(),
  last_sign_in_at: ts.nullable(),
  providers: z.array(z.string()),
  balance: n,
  is_admin: z.boolean(),
  leagues: n,
})
export type AdminUser = z.infer<typeof adminUserSchema>

export const adminUserDetailSchema = z.object({
  user: z
    .object({
      id: z.uuid(),
      username: z.string().nullable(),
      wallet_address: z.string().nullable(),
      email: z.string().nullable(),
      created_at: ts,
      frozen_at: ts.nullable(),
      providers: z.array(z.string()),
      last_sign_in_at: ts.nullable(),
    })
    .nullable(),
  balance: n,
  ledger: z.array(
    z.object({
      id: n,
      amount: n,
      balance_after: n,
      created_at: ts,
      operation: z.string(),
      idempotency_key: z.string(),
      league_id: z.string().nullable(),
      metadata: z.record(z.string(), z.unknown()),
    }),
  ),
  leagues: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      status: z.string(),
      custody: custodySchema,
      buy_in: n,
      joined_at: ts,
    }),
  ),
  deposits: z.array(z.object({ id: z.uuid(), amount: n, status: depositStatusSchema }).loose()),
  withdrawals: z.array(
    z.object({ id: z.uuid(), amount: n, status: withdrawalStatusSchema }).loose(),
  ),
})
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>

export const adminWithdrawalSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  username: z.string().nullable(),
  amount: n,
  asset: z.string(),
  destination: z.string(),
  status: withdrawalStatusSchema,
  signature: z.string().nullable(),
  error: z.string().nullable(),
  created_at: ts,
  updated_at: ts,
  approved_at: ts.nullable(),
  settled_at: ts.nullable(),
})
export type AdminWithdrawal = z.infer<typeof adminWithdrawalSchema>

export const adminDepositSchema = z.object({
  id: z.uuid(),
  user_id: z.uuid(),
  username: z.string().nullable(),
  amount: n,
  asset: z.string(),
  deposit_address: z.string(),
  status: depositStatusSchema,
  sweep_signature: z.string().nullable(),
  error: z.string().nullable(),
  created_at: ts,
  updated_at: ts,
})
export type AdminDeposit = z.infer<typeof adminDepositSchema>

export const adminLeagueSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: z.string(),
  custody: custodySchema,
  asset: z.string().nullable(),
  buy_in_lamports: n,
  created_at: ts,
  competition_id: n.nullable(),
  competition_name: z.string().nullable(),
  matchday_from: n.nullable(),
  matchday_to: n.nullable(),
  locked_at: ts.nullable(),
  scored_at: ts.nullable(),
  settled_at: ts.nullable(),
  creator_username: z.string().nullable(),
  members: n,
  pool: n,
  lock_at: ts.nullable(),
})
export type AdminLeague = z.infer<typeof adminLeagueSchema>

export const jobRunSchema = z.object({
  id: n,
  job: z.string(),
  status: z.enum(['running', 'ok', 'error']),
  started_at: ts,
  finished_at: ts.nullable(),
  duration_ms: n.nullable(),
  details: z.unknown(),
  error: z.string().nullable(),
})
export type JobRun = z.infer<typeof jobRunSchema>

export const configEntrySchema = z.object({
  key: z.string(),
  value: z.unknown(),
  is_public: z.boolean(),
  description: z.string().nullable(),
  updated_at: ts,
})
export type ConfigEntry = z.infer<typeof configEntrySchema>

export const adminJobsSchema = z.object({
  health: systemHealthSchema,
  runs: z.array(jobRunSchema),
  config: z.array(configEntrySchema),
})
export type AdminJobs = z.infer<typeof adminJobsSchema>

export const auditEntrySchema = z.object({
  id: n,
  admin_id: z.uuid(),
  admin_username: z.string().nullable(),
  action: z.string(),
  target_type: z.string().nullable(),
  target_id: z.string().nullable(),
  reason: z.string().nullable(),
  details: z.unknown(),
  created_at: ts,
})
export type AuditEntry = z.infer<typeof auditEntrySchema>

export const simFixtureSchema = z.object({
  external_id: n,
  matchday: n.nullable(),
  kickoff_at: ts,
  home: z.string(),
  away: z.string(),
  status: z.string(),
  result: z.object({ home: n, away: n }).nullable(),
  locked_at: ts.nullable(),
  plan_home: n.nullable(),
  plan_away: n.nullable(),
  forced: z.boolean().nullable(),
})
export type SimFixture = z.infer<typeof simFixtureSchema>
