import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { CreateLeagueInput } from '@prediq/shared'
import {
  createLeague,
  fetchLeague,
  fetchLeaguePreview,
  fetchMyLeagues,
  joinLeagueByCode,
  removeMember,
  rotateInviteCode,
} from '@/lib/leagues'
import { useAuthStore } from '@/stores/auth'

export const leagueKeys = {
  all: ['leagues'] as const,
  mine: () => [...leagueKeys.all, 'mine'] as const,
  detail: (id: string) => [...leagueKeys.all, 'detail', id] as const,
  preview: (code: string) => ['league-preview', code] as const,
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
    mutationFn: (input: CreateLeagueInput) => {
      if (!auth.user) throw new Error('not_authenticated')
      return createLeague(input, auth.user.id)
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
