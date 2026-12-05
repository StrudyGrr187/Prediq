import { computed, onScopeDispose, watch } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { useAuthStore } from '@/stores/auth'
import { supabase } from '@/lib/supabase'
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/lib/notifications'

export const notificationKeys = {
  all: ['notifications'] as const,
  mine: () => [...notificationKeys.all, 'mine'] as const,
}

// A composable can be mounted more than once (for example during route/layout
// transitions). Supabase returns the existing channel for an already-used
// topic, so the topic must be unique across composable instances as well as
// across auth changes.
let notificationChannelInstance = 0

export function useNotifications() {
  const auth = useAuthStore()
  const qc = useQueryClient()

  const query = useQuery({
    queryKey: notificationKeys.mine(),
    queryFn: () => fetchNotifications(30),
    enabled: computed(() => auth.isAuthenticated),
  })

  // Realtime subscription for instant in-app alerts
  let channel: RealtimeChannel | null = null
  let subscribedUserId: string | null = null
  let subscriptionGeneration = 0

  function removeChannel() {
    const current = channel
    channel = null
    subscribedUserId = null
    if (current && supabase) void supabase.removeChannel(current)
  }

  watch(
    () => auth.user?.id,
    (userId) => {
      if (userId === subscribedUserId) return

      subscriptionGeneration++
      removeChannel()
      if (!userId || !supabase) return

      const generation = subscriptionGeneration
      const instance = ++notificationChannelInstance
      const nextChannel = supabase.channel(`user-notifications:${userId}:${generation}:${instance}`)
      nextChannel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          void qc.invalidateQueries({ queryKey: notificationKeys.mine() })
        },
      )
      channel = nextChannel
      subscribedUserId = userId
      void nextChannel.subscribe()
    },
    { immediate: true },
  )

  onScopeDispose(() => {
    subscriptionGeneration++
    removeChannel()
  })

  const unreadCount = computed(
    () => query.data.value?.filter((n) => n.read_at === null).length ?? 0,
  )

  const markRead = useMutation({
    mutationFn: (id: string) => markNotificationRead(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: notificationKeys.mine() })
    },
  })

  const markAllRead = useMutation({
    mutationFn: () => markAllNotificationsRead(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: notificationKeys.mine() })
    },
  })

  return {
    ...query,
    unreadCount,
    markRead,
    markAllRead,
  }
}
