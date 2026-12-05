import { z } from 'zod'
import {
  adminDepositSchema,
  adminJobsSchema,
  adminLeagueSchema,
  adminOverviewSchema,
  adminUserDetailSchema,
  adminUserSchema,
  adminWithdrawalSchema,
  auditEntrySchema,
  simFixtureSchema,
  type AdminDeposit,
  type AdminJobs,
  type AdminLeague,
  type AdminOverview,
  type AdminUser,
  type AdminUserDetail,
  type AdminWithdrawal,
  type AuditEntry,
  type SimFixture,
  type WithdrawalStatus,
} from '@prediq/shared'
import { supabase } from './supabase'

const ADMIN_ERROR_COPY: Record<string, string> = {
  not_admin: 'Dafür brauchst du Admin-Rechte.',
  reason_required: 'Bitte gib eine Begründung an (mindestens 5 Zeichen).',
  invalid_amount: 'Der Betrag ist ungültig.',
  insufficient_funds: 'Das Guthaben reicht für diese Korrektur nicht.',
  invalid_state: 'Der Vorgang ist nicht mehr in diesem Zustand.',
  user_not_found: 'Nutzer nicht gefunden.',
  league_not_found: 'Liga nicht gefunden.',
  onchain_league: 'Legacy-Ligen on-chain lassen sich hier nicht stornieren.',
  unknown_key: 'Diesen Schalter gibt es nicht.',
  invalid_value: 'Der Wert hat den falschen Typ.',
  fixture_not_simulated: 'Das ist kein Testspiel.',
  fixture_finished: 'Das Spiel ist schon beendet.',
  invalid_score: 'Das Ergebnis ist ungültig.',
  invalid_minutes: 'Bitte zwischen 1 Minute und 7 Tagen wählen.',
}

export class AdminError extends Error {
  readonly code: string
  constructor(code: string) {
    super(ADMIN_ERROR_COPY[code] ?? 'Hat nicht geklappt. Nochmal versuchen?')
    this.name = 'AdminError'
    this.code = code
  }
}

async function rpc<T>(fn: string, args: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
  if (!supabase) throw new AdminError('unknown')
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new AdminError(error.message.trim())
  return schema.parse(data)
}

const anyResult = z.unknown()

export const adminApi = {
  overview: (): Promise<AdminOverview> => rpc('admin_overview', {}, adminOverviewSchema),
  users: (query: string): Promise<AdminUser[]> =>
    rpc('admin_list_users', { p_query: query || null, p_limit: 100 }, z.array(adminUserSchema)),
  userDetail: (id: string): Promise<AdminUserDetail> =>
    rpc('admin_user_detail', { p_user_id: id }, adminUserDetailSchema),
  withdrawals: (status: WithdrawalStatus | null): Promise<AdminWithdrawal[]> =>
    rpc(
      'admin_list_withdrawals',
      { p_status: status, p_limit: 200 },
      z.array(adminWithdrawalSchema),
    ),
  deposits: (): Promise<AdminDeposit[]> =>
    rpc('admin_list_deposits', { p_limit: 200 }, z.array(adminDepositSchema)),
  leagues: (status: string | null): Promise<AdminLeague[]> =>
    rpc('admin_list_leagues', { p_status: status, p_limit: 200 }, z.array(adminLeagueSchema)),
  jobs: (): Promise<AdminJobs> => rpc('admin_list_jobs', { p_limit: 80 }, adminJobsSchema),
  audit: (): Promise<AuditEntry[]> =>
    rpc('admin_audit', { p_limit: 100 }, z.array(auditEntrySchema)),
  simFixtures: (): Promise<SimFixture[]> =>
    rpc('admin_sim_overview', {}, z.array(simFixtureSchema)),

  adjustBalance: (userId: string, amount: number, reason: string) =>
    rpc(
      'admin_adjust_balance',
      { p_user_id: userId, p_amount: amount, p_reason: reason, p_request_id: crypto.randomUUID() },
      anyResult,
    ),
  setFrozen: (userId: string, frozen: boolean, reason: string) =>
    rpc('admin_set_frozen', { p_user_id: userId, p_frozen: frozen, p_reason: reason }, anyResult),
  approveWithdrawal: (id: string) => rpc('admin_approve_withdrawal', { p_id: id }, anyResult),
  rejectWithdrawal: (id: string, reason: string) =>
    rpc('admin_reject_withdrawal', { p_id: id, p_reason: reason }, anyResult),
  cancelLeague: (id: string, reason: string) =>
    rpc('admin_cancel_league', { p_league_id: id, p_reason: reason }, anyResult),
  runLifecycle: () => rpc('admin_run_lifecycle', {}, anyResult),
  setConfig: (key: string, value: unknown, reason: string) =>
    rpc('admin_set_config', { p_key: key, p_value: value, p_reason: reason }, anyResult),
  simGenerate: (minutes: number) =>
    rpc('admin_sim_generate', { p_minutes_from_now: minutes }, anyResult),
  simKickoffNow: (matchday: number) =>
    rpc('admin_sim_kickoff_now', { p_matchday: matchday }, anyResult),
  simFinishMatchday: (matchday: number) =>
    rpc('admin_sim_finish_matchday', { p_matchday: matchday }, anyResult),
  simSetResult: (fixtureId: number, home: number, away: number, finish: boolean) =>
    rpc(
      'admin_sim_set_result',
      { p_fixture_id: fixtureId, p_home: home, p_away: away, p_finish: finish },
      anyResult,
    ),
}

/** German labels for league states in the admin views (never show raw DB values). */
export const LEAGUE_STATUS_LABELS: Record<string, string> = {
  draft: 'Entwurf',
  open: 'Offen',
  live: 'Live',
  settling: 'Wird abgerechnet',
  settled: 'Abgerechnet',
  cancelled: 'Abgesagt',
}
