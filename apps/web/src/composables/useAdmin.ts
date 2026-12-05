import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { WithdrawalStatus } from '@prediq/shared'
import { adminApi } from '@/lib/admin'

/** Admin panel queries. Every RPC re-checks the admin role server-side. */
export const adminKeys = {
  all: ['admin'] as const,
  overview: () => [...adminKeys.all, 'overview'] as const,
  users: (q: string) => [...adminKeys.all, 'users', q] as const,
  user: (id: string) => [...adminKeys.all, 'user', id] as const,
  withdrawals: (status: WithdrawalStatus | null) =>
    [...adminKeys.all, 'withdrawals', status] as const,
  deposits: () => [...adminKeys.all, 'deposits'] as const,
  leagues: (status: string | null) => [...adminKeys.all, 'leagues', status] as const,
  jobs: () => [...adminKeys.all, 'jobs'] as const,
  audit: () => [...adminKeys.all, 'audit'] as const,
  sim: () => [...adminKeys.all, 'sim'] as const,
}

export function useAdminOverview() {
  return useQuery({
    queryKey: adminKeys.overview(),
    queryFn: adminApi.overview,
    refetchInterval: 15_000,
  })
}

export function useAdminUsers(query: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => adminKeys.users(toValue(query))),
    queryFn: () => adminApi.users(toValue(query)),
  })
}

export function useAdminUser(id: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => adminKeys.user(toValue(id) ?? '')),
    queryFn: () => adminApi.userDetail(toValue(id) as string),
    enabled: computed(() => toValue(id) !== null),
  })
}

export function useAdminWithdrawals(status: MaybeRefOrGetter<WithdrawalStatus | null>) {
  return useQuery({
    queryKey: computed(() => adminKeys.withdrawals(toValue(status))),
    queryFn: () => adminApi.withdrawals(toValue(status)),
    refetchInterval: 15_000,
  })
}

export function useAdminDeposits() {
  return useQuery({
    queryKey: adminKeys.deposits(),
    queryFn: adminApi.deposits,
    refetchInterval: 30_000,
  })
}

export function useAdminLeagues(status: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => adminKeys.leagues(toValue(status))),
    queryFn: () => adminApi.leagues(toValue(status)),
  })
}

export function useAdminJobs() {
  return useQuery({ queryKey: adminKeys.jobs(), queryFn: adminApi.jobs, refetchInterval: 30_000 })
}

export function useAdminAudit() {
  return useQuery({ queryKey: adminKeys.audit(), queryFn: adminApi.audit })
}

export function useAdminSim() {
  return useQuery({
    queryKey: adminKeys.sim(),
    queryFn: adminApi.simFixtures,
    refetchInterval: 10_000,
  })
}

/** Runs any admin write and refreshes every admin view afterwards. */
export function useAdminAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    // Balances, leagues and fixtures change under everyone's feet: refresh all.
    onSettled: () => void qc.invalidateQueries(),
  })
}
