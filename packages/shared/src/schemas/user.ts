import { z } from 'zod'
import { walletAddressSchema } from './common'

export const userSchema = z.object({
  id: z.uuid(),
  // Phase 7: Google/e-mail accounts start without a wallet.
  wallet_address: walletAddressSchema.nullable(),
  username: z.string().min(2).max(32).nullable(),
  avatar_url: z.string().nullable(),
  created_at: z.string(),
})

export type User = z.infer<typeof userSchema>
