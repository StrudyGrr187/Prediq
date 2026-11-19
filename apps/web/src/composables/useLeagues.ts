import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreateLeagueInput } from '@prediq/shared'
import {
  createLeague,
  fetchCompetitions,
  fetchDiscoverLeagues,
  fetchLeague,
  fetchLeagueBindingStatus,
  fetchLeaguePreview,
  fetchMyLeagues,
  joinLeagueByCode,
  removeMember,
  requestLeagueSync,
  rotateInviteCode,
  setLeagueCompetition,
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
export function useLeague(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => leagueKeys.detail(toValue(id))),
    queryFn: () => fetchLeague(toValue(id)),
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
  const auth = useAuthStore()
  const qc = useQueryClient()
  return useMutation({
    // For paid leagues `joinDeadlineUnix` is stored on the draft so the co-sign
    // verification can match the on-chain join deadline byte for byte.
    mutationFn: (vars: { input: CreateLeagueInput; joinDeadlineUnix?: number }) => {
      if (!auth.user) throw new Error('not_authenticated')
      return createLeague(vars.input, auth.user.id, vars.joinDeadlineUnix)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: leagueKeys.mine() })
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
    },
  })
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
    enabled: computed(
      () => auth.isAuthenticated && (options.enabled ? toValue(options.enabled) : true),
    ),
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
