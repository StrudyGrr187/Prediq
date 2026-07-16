import { z } from 'zod'

/** Solana address: base58, 32–44 chars */
export const walletAddressSchema = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Invalid Solana address')

export type WalletAddress = z.infer<typeof walletAddressSchema>

/** Solana transaction signature: base58, 64–88 chars. */
export const txSignatureSchema = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, 'Invalid transaction signature')

export type TxSignature = z.infer<typeof txSignatureSchema>
