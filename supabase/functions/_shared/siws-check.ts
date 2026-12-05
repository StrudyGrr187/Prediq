// Strict, shared SIWS verification for sign-in (siws-verify) and wallet linking
// (link-wallet). Fail-closed: without SITE_DOMAIN nothing verifies.
//   * domain must be one of SITE_DOMAIN (comma list), the URI's host must equal it
//   * chainId must equal SIWS_CHAIN (default solana:devnet)
//   * issuedAt within SIWS_MAX_AGE_MS
//   * the nonce is single-use, bound to the wallet AND to the purpose: a login
//     nonce has no user_id; a link nonce carries the requesting user's id
//   * ed25519 signature over the server-rebuilt canonical message
import { z } from 'npm:zod@4'
import { ed25519 } from 'npm:@noble/curves@1/ed25519'
import bs58 from 'npm:bs58@6'
import { buildSiwsMessage, SIWS_MAX_AGE_MS } from './siws.ts'
import type { ServiceClient } from './user-auth.ts'

export const siwsFieldsSchema = z.object({
  domain: z.string().min(1).max(100),
  address: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
  statement: z.string().min(1).max(200),
  uri: z.url(),
  nonce: z.string().min(16).max(128),
  issuedAt: z.iso.datetime(),
  chainId: z.enum(['solana:devnet', 'solana:mainnet']),
})

export const siwsRequestSchema = z.object({
  fields: siwsFieldsSchema,
  signature: z.string().min(64).max(128),
})

export type SiwsRequest = z.infer<typeof siwsRequestSchema>

export type SiwsCheck = { ok: true } | { ok: false; status: number; error: string }

export function expectedChain(): string {
  return Deno.env.get('SIWS_CHAIN') ?? 'solana:devnet'
}

export async function checkSiws(
  admin: ServiceClient,
  { fields, signature }: SiwsRequest,
  boundUserId: string | null,
): Promise<SiwsCheck> {
  // One host in production; local dev may list both dev hosts, comma-separated
  // ("localhost:5173,127.0.0.1:5173") — Vite advertises localhost, docs use 127.0.0.1.
  const domains = (Deno.env.get('SITE_DOMAIN') ?? '')
    .split(',')
    .map((d) => d.trim())
    .filter((d) => d.length > 0)
  if (domains.length === 0) {
    console.error('SITE_DOMAIN is not configured — SIWS refused')
    return { ok: false, status: 500, error: 'not_configured' }
  }
  if (!domains.includes(fields.domain)) {
    return { ok: false, status: 401, error: 'domain mismatch' }
  }
  let uriHost = ''
  try {
    uriHost = new URL(fields.uri).host
  } catch {
    uriHost = ''
  }
  // The URI must point at the very host the message names, not just any allowed one.
  if (uriHost !== fields.domain) return { ok: false, status: 401, error: 'uri mismatch' }
  if (fields.chainId !== expectedChain()) return { ok: false, status: 401, error: 'chain mismatch' }
  if (Math.abs(Date.now() - Date.parse(fields.issuedAt)) > SIWS_MAX_AGE_MS) {
    return { ok: false, status: 401, error: 'message expired' }
  }

  // Verify the signature BEFORE burning the nonce, so a forged request cannot
  // consume somebody else's pending nonce.
  let valid = false
  try {
    valid = ed25519.verify(
      bs58.decode(signature),
      new TextEncoder().encode(buildSiwsMessage(fields)),
      bs58.decode(fields.address),
    )
  } catch {
    valid = false
  }
  if (!valid) return { ok: false, status: 401, error: 'invalid signature' }

  let consume = admin
    .from('auth_nonces')
    .update({ used_at: new Date().toISOString() })
    .eq('nonce', fields.nonce)
    .eq('wallet_address', fields.address)
    .is('used_at', null)
    .gt('expires_at', new Date().toISOString())
  consume = boundUserId === null ? consume.is('user_id', null) : consume.eq('user_id', boundUserId)
  const { data: nonceRow } = await consume.select('nonce').maybeSingle()
  if (!nonceRow) return { ok: false, status: 401, error: 'invalid or expired nonce' }

  return { ok: true }
}
