import { z } from 'zod'
import { notificationSchema, type Notification } from '@prediq/shared'
import { supabase } from './supabase'

export async function fetchNotifications(limit = 20): Promise<Notification[]> {
  if (!supabase) return []
  const { data, error } = await supabase
    .from('notifications')
    .select('id, user_id, type, payload, read_at, created_at')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error
  if (!data) return []
  return z.array(notificationSchema).parse(data)
}

export async function markNotificationRead(id: string): Promise<boolean> {
  if (!supabase) return false
  const { data, error } = await supabase.rpc('mark_notification_read', {
    p_notification_id: id,
  })
  if (error) throw error
  return Boolean(data)
}

export async function markAllNotificationsRead(): Promise<number> {
  if (!supabase) return 0
  const { data, error } = await supabase.rpc('mark_all_notifications_read')
  if (error) throw error
  return typeof data === 'number' ? data : 0
}
