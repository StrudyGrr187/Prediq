import {
  dashboardFeedItemSchema,
  recentActivityItemSchema,
  userSchema,
  userStatsSchema,
  type DashboardFeedItem,
  type RecentActivityItem,
  type User,
  type UserStats,
} from '@prediq/shared'
import { z } from 'zod'
import { supabase } from './supabase'

export async function fetchUserStats(userId?: string): Promise<UserStats | null> {
  if (!supabase) return null
  const { data, error } = await supabase.rpc('get_user_stats', {
    p_user_id: userId ?? null,
  })
  if (error) throw error
  if (!data) return null
  return userStatsSchema.parse(data)
}

export async function fetchDashboardFeed(limit = 5): Promise<DashboardFeedItem[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_dashboard_feed', {
    p_limit: limit,
  })
  if (error) throw error
  if (!data || !Array.isArray(data)) return []
  return z.array(dashboardFeedItemSchema).parse(data)
}

export async function fetchUserRecentActivity(limit = 10): Promise<RecentActivityItem[]> {
  if (!supabase) return []
  const { data, error } = await supabase.rpc('get_user_recent_activity', {
    p_limit: limit,
  })
  if (error) throw error
  if (!data || !Array.isArray(data)) return []
  return z.array(recentActivityItemSchema).parse(data)
}

export async function updateUsername(newUsername: string): Promise<User> {
  if (!supabase) throw new Error('supabase_not_configured')
  const { data, error } = await supabase.rpc('update_username', {
    p_username: newUsername,
  })
  if (error) throw error
  return userSchema.parse(data)
}
