import { z } from 'zod'
import { walletAddressSchema } from './schemas/common'

/**
 * Sign-In with Solana (SIWS / CAIP-122 style) message.
 *
 * The client requests a nonce, builds this message, has the wallet sign it
 * via `signMessage`, and sends the *fields* + signature to `siws-verify`.
 * The server rebuilds the canonical message from the fields — never trusting
 * a client-supplied message string — and verifies the ed25519 signature.
 */
export interface SiwsFields {
  domain: string
  address: string
  statement: string
  uri: string
  nonce: string
  issuedAt: string
  chainId: 'solana:devnet' | 'solana:mainnet'
}

export const siwsFieldsSchema = z.object({
  domain: z.string().min(1).max(100),
  address: walletAddressSchema,
  statement: z.string().min(1).max(200),
  uri: z.url(),
  nonce: z.string().min(16).max(128),
  issuedAt: z.iso.datetime(),
  chainId: z.enum(['solana:devnet', 'solana:mainnet']),
}) satisfies z.ZodType<SiwsFields>

export const siwsVerifyRequestSchema = z.object({
  fields: siwsFieldsSchema,
  /** base58-encoded ed25519 signature of the UTF-8 message bytes */
  signature: z.string().min(64).max(128),
})

export type SiwsVerifyRequest = z.infer<typeof siwsVerifyRequestSchema>

export const DEFAULT_STATEMENT = 'Melde dich bei Prediq an. Diese Signatur kostet nichts.'

/** Max clock skew / message age accepted by the server (ms). */
export const SIWS_MAX_AGE_MS = 5 * 60 * 1000

export function buildSiwsMessage(f: SiwsFields): string {
  return [
    `${f.domain} wants you to sign in with your Solana account:`,
    f.address,
    '',
    f.statement,
    '',
    `URI: ${f.uri}`,
    'Version: 1',
    `Chain ID: ${f.chainId}`,
    `Nonce: ${f.nonce}`,
    `Issued At: ${f.issuedAt}`,
  ].join('\n')
}
