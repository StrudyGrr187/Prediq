import { z } from 'zod'

export const notificationTypeSchema = z.enum([
  'member_joined',
  'league_status',
  'claim_available',
  'general',
])

export type NotificationType = z.infer<typeof notificationTypeSchema>

export const notificationSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  type: notificationTypeSchema.or(z.string()),
  payload: z.record(z.string(), z.unknown()),
  read_at: z.string().nullable(),
  created_at: z.string(),
})

export type Notification = z.infer<typeof notificationSchema>
