import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import { useAuthStore } from '@/stores/auth'
import {
  fetchDashboardFeed,
  fetchUserRecentActivity,
  fetchUserStats,
  updateUsername,
} from '@/lib/stats'

export const statsKeys = {
  all: ['stats'] as const,
  user: (userId?: string) => [...statsKeys.all, 'user', userId ?? 'me'] as const,
  dashboard: () => [...statsKeys.all, 'dashboard'] as const,
  activity: (userId?: string) => [...statsKeys.all, 'activity', userId ?? 'me'] as const,
}

export function useUserStats(userId?: MaybeRefOrGetter<string | undefined>) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: computed(() => statsKeys.user(toValue(userId))),
    queryFn: () => fetchUserStats(toValue(userId)),
    enabled: computed(() => auth.isAuthenticated),
  })
}

export function useDashboardFeed(limit = 5) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: statsKeys.dashboard(),
    queryFn: () => fetchDashboardFeed(limit),
    enabled: computed(() => auth.isAuthenticated),
    refetchInterval: 30_000,
  })
}

export function useUserRecentActivity(limit = 10) {
  const auth = useAuthStore()
  return useQuery({
    queryKey: statsKeys.activity(),
    queryFn: () => fetchUserRecentActivity(limit),
    enabled: computed(() => auth.isAuthenticated),
  })
}

export function useUpdateUsername() {
  const auth = useAuthStore()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (newUsername: string) => updateUsername(newUsername),
    onSuccess: (updatedUser) => {
      if (auth.user) {
        auth.user.username = updatedUser.username
      }
      void qc.invalidateQueries({ queryKey: statsKeys.all })
    },
  })
}
