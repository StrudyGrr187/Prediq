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
    if (!channel || !supabase) return
    void supabase.removeChannel(channel)
    channel = null
    subscribedUserId = null
  }

  watch(
    () => auth.user?.id,
    (userId) => {
      if (userId === subscribedUserId) return

      subscriptionGeneration++
      removeChannel()
      if (!userId || !supabase) return

      const generation = subscriptionGeneration
      const nextChannel = supabase.channel(`user-notifications:${userId}`)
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

      void nextChannel.subscribe(() => {
        if (generation !== subscriptionGeneration && channel === nextChannel) removeChannel()
      })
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
