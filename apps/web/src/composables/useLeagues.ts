import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreateLeagueInput } from '@prediq/shared'
import {
  cancelLeague,
  createLeague,
  fetchCompetitionMatchdays,
  fetchCompetitions,
  fetchDiscoverLeagues,
  fetchLeague,
  fetchLeagueBindingStatus,
  fetchLeagueMoney,
  fetchLeaguePreview,
  fetchMyLeagues,
  joinLeagueByCode,
  removeMember,
  requestLeagueSync,
  rotateInviteCode,
  setLeagueCompetition,
  startLeague,
  type DiscoverFilters,
} from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'

export const leagueKeys = {
  all: ['leagues'] as const,
  mine: () => [...leagueKeys.all, 'mine'] as const,
  discover: (filters?: DiscoverFilters) => [...leagueKeys.all, 'discover', filters ?? {}] as const,
  detail: (id: string) => [...leagueKeys.all, 'detail', id] as const,
  preview: (code: string) => ['league-preview', code] as const,
  binding: (id: string) => [...leagueKeys.all, 'binding', id] as const,
  money: (id: string) => [...leagueKeys.all, 'money', id] as const,
  competitions: () => ['competitions'] as const,
}

/** Grid of leagues the signed-in user belongs to. */
export function useMyLeagues() {
  const auth = useAuthStore()
  return useQuery({
    queryKey: leagueKeys.mine(),
    queryFn: fetchMyLeagues,
    enabled: computed(() => auth.isAuthenticated),
  })
}

/** Public leagues for discovery / explore. */
export function useDiscoverLeagues(filters?: MaybeRefOrGetter<DiscoverFilters | undefined>) {
  return useQuery({
    queryKey: computed(() => leagueKeys.discover(toValue(filters))),
    queryFn: () => fetchDiscoverLeagues(toValue(filters)),
    staleTime: 30_000,
  })
}

/** Single league with members. */
export function useLeague(
  id: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  return useQuery({
    queryKey: computed(() => leagueKeys.detail(toValue(id))),
    queryFn: () => fetchLeague(toValue(id)),
    enabled: computed(() => toValue(options.enabled ?? true)),
    // Paid leagues flip open → live → settled/cancelled in the background (cron);
    // keep the header badge in step with the pool panel while that can happen.
    refetchInterval: (query) => {
      const l = query.state.data
      return l && l.custody !== 'none' && (l.status === 'open' || l.status === 'live')
        ? 20_000
        : false
    },
  })
}

/** Public join preview — enabled even without auth. */
export function useLeaguePreview(code: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => leagueKeys.preview(toValue(code))),
    queryFn: () => fetchLeaguePreview(toValue(code)),
    retry: false,
    staleTime: 0,
  })
}

export function useCreateLeague() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (vars: { input: CreateLeagueInput }) => createLeague(vars.input),
    onSuccess: (_created, vars) => {
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
      if (vars.input.buy_in_lamports > 0) void qc.invalidateQueries({ queryKey: ['wallet'] })
    },
  })
}

export function useJoinLeague() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (code: string) => joinLeagueByCode(code),
    onSuccess: (leagueId) => {
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(leagueId) })
      void qc.invalidateQueries({ queryKey: leagueKeys.money(leagueId) })
      void qc.invalidateQueries({ queryKey: ['wallet'] })
    },
  })
}

export function useLeagueMoney(
  leagueId: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  return useQuery({
    queryKey: computed(() => leagueKeys.money(toValue(leagueId))),
    queryFn: () => fetchLeagueMoney(toValue(leagueId)),
    enabled: computed(() => toValue(options.enabled ?? true)),
    refetchInterval: 20_000,
  })
}

export function useCompetitionMatchdays(competitionId: MaybeRefOrGetter<number | null>) {
  return useQuery({
    queryKey: computed(() => ['competitions', 'matchdays', toValue(competitionId)] as const),
    queryFn: () => fetchCompetitionMatchdays(toValue(competitionId) as number),
    enabled: computed(() => toValue(competitionId) !== null),
    staleTime: 60_000,
  })
}

/** Creator actions on a ledger league: start early or cancel (refunds everyone). */
export function useLedgerLeagueActions(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  const refresh = () => {
    const id = toValue(leagueId)
    void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
    void qc.invalidateQueries({ queryKey: leagueKeys.money(id) })
    void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
    void qc.invalidateQueries({ queryKey: ['wallet'] })
  }
  const start = useMutation({
    mutationFn: () => startLeague(toValue(leagueId)),
    onSuccess: refresh,
  })
  const cancel = useMutation({
    mutationFn: () => cancelLeague(toValue(leagueId)),
    onSuccess: refresh,
  })
  return { start, cancel }
}

export function useRotateInviteCode() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (leagueId: string) => rotateInviteCode(leagueId),
    onSuccess: (_code, leagueId) => {
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(leagueId) })
    },
  })
}

/** The active competition catalog — picker data source (rarely changes). */
export function useCompetitions() {
  return useQuery({
    queryKey: leagueKeys.competitions(),
    queryFn: fetchCompetitions,
    staleTime: 60 * 60 * 1000,
  })
}

/**
 * Binding + sync status for a league. While a bound league's schedule pull is
 * still pending, poll so the matchday waiting state resolves without a reload.
 */
export function useLeagueBindingStatus(
  leagueId: MaybeRefOrGetter<string>,
  options: { enabled?: MaybeRefOrGetter<boolean> } = {},
) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: computed(() => leagueKeys.binding(toValue(leagueId))),
    queryFn: () => fetchLeagueBindingStatus(toValue(leagueId)),
    enabled: computed(() => auth.isAuthenticated && toValue(options.enabled ?? true)),
    refetchInterval: (query) => {
      const data = query.state.data
      return data?.bound && data.schedule_synced_at === null ? 30_000 : false
    },
  })
}

export function useSetLeagueCompetition(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (competitionId: number) => setLeagueCompetition(toValue(leagueId), competitionId),
    onSuccess: () => {
      const id = toValue(leagueId)
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(id) })
      void qc.invalidateQueries({ queryKey: leagueKeys.binding(id) })
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
    },
  })
}

export function useRequestLeagueSync() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (leagueId: string) => requestLeagueSync(leagueId),
    onSettled: (_d, _e, leagueId) => {
      void qc.invalidateQueries({ queryKey: leagueKeys.binding(leagueId) })
    },
  })
}

export function useRemoveMember(leagueId: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (userId: string) => removeMember(toValue(leagueId), userId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: leagueKeys.detail(toValue(leagueId)) })
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
    },
  })
}
