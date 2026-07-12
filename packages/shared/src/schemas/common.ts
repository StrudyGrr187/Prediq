import { z } from 'zod'

/** Solana address: base58, 32–44 chars */
export const walletAddressSchema = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Invalid Solana address')

export type WalletAddress = z.infer<typeof walletAddressSchema>
