import { z } from 'zod'
import {
  faucetResultSchema,
  ledgerEntrySchema,
  publicConfigSchema,
  walletSummarySchema,
  withdrawalRequestSchema,
  type LedgerEntry,
  type PublicConfig,
  type WalletSummary,
  type WithdrawalRequest,
} from '@prediq/shared'
import { supabase } from './supabase'

/** Stable machine codes from the wallet RPCs / functions → German copy. */
const WALLET_ERROR_COPY: Record<string, string> = {
  not_authenticated: 'Bitte zuerst anmelden.',
  faucet_disabled: 'Test-Guthaben ist gerade abgeschaltet.',
  faucet_cooldown: 'Du hast gerade erst Test-Guthaben abgeholt. Bitte warte kurz.',
  account_frozen: 'Dein Konto ist gesperrt. Bitte melde dich beim Support.',
  insufficient_funds: 'Dein Guthaben reicht dafür nicht.',
  withdrawals_disabled: 'Auszahlungen sind gerade pausiert.',
  below_min_withdrawal: 'Der Betrag liegt unter der Mindestauszahlung.',
  invalid_destination: 'Diese Adresse können wir nicht auszahlen. Bitte prüfe sie.',
  daily_limit: 'Damit überschreitest du dein Tageslimit für Auszahlungen.',
  invalid_request: 'Bitte prüfe Betrag und Adresse.',
  invalid_state: 'Diese Auszahlung lässt sich nicht mehr ändern.',
  withdrawal_not_found: 'Auszahlung nicht gefunden.',
  deposits_unavailable: 'Einzahlungen sind gerade nicht erreichbar. Versuch es gleich noch einmal.',
  withdrawals_unavailable:
    'Auszahlungen sind gerade nicht erreichbar. Versuch es gleich noch einmal.',
}

export class WalletError extends Error {
  readonly code: string
  constructor(code: string) {
    super(WALLET_ERROR_COPY[code] ?? 'Hat nicht geklappt. Nochmal versuchen?')
    this.name = 'WalletError'
    this.code = code
  }
}

function client() {
  if (!supabase) throw new WalletError('unknown')
  return supabase
}

function rpcError(message: string | undefined): WalletError {
  return new WalletError((message ?? '').trim())
}

/** Reads `{ error: code }` from a failed function call. */
async function functionError(error: unknown, fallback: string): Promise<WalletError> {
  const context =
    error && typeof error === 'object' && 'context' in error
      ? (error as { context?: unknown }).context
      : null
  if (context instanceof Response) {
    const body = (await context
      .clone()
      .json()
      .catch(() => null)) as { error?: unknown } | null
    if (body && typeof body.error === 'string') return new WalletError(body.error)
  }
  return new WalletError(fallback)
}

export async function fetchPublicConfig(): Promise<PublicConfig> {
  const { data, error } = await client().rpc('get_public_config')
  if (error) throw rpcError(error.message)
  return publicConfigSchema.parse(data ?? {})
}

export async function fetchMyWallet(): Promise<WalletSummary> {
  const { data, error } = await client().rpc('get_my_wallet')
  if (error) throw rpcError(error.message)
  return walletSummarySchema.parse(data)
}

export async function fetchMyLedger(limit = 50, beforeId?: number): Promise<LedgerEntry[]> {
  const { data, error } = await client().rpc('get_my_ledger', {
    p_limit: limit,
    p_before_id: beforeId ?? null,
  })
  if (error) throw rpcError(error.message)
  return z.array(ledgerEntrySchema).parse(data ?? [])
}

export async function claimFaucet(): Promise<z.infer<typeof faucetResultSchema>> {
  const { data, error } = await client().rpc('claim_faucet')
  if (error) throw rpcError(error.message)
  return faucetResultSchema.parse(data)
}

export interface DepositAddress {
  address: string
  token_account: string
  mint: string
  decimals: number
  cluster: string
}

const depositAddressSchema = z.object({
  address: z.string(),
  token_account: z.string(),
  mint: z.string(),
  decimals: z.number().int(),
  cluster: z.string(),
})

export async function fetchDepositAddress(): Promise<DepositAddress> {
  const { data, error } = await client().functions.invoke('deposit-address', { body: {} })
  if (error) throw await functionError(error, 'deposits_unavailable')
  return depositAddressSchema.parse(data)
}

/** "Einzahlung prüfen": scans the caller's own deposit address now. */
export async function checkDeposit(): Promise<string> {
  const { data, error } = await client().functions.invoke('deposit-scan', { body: {} })
  if (error) throw await functionError(error, 'deposits_unavailable')
  return z.object({ status: z.string() }).parse(data).status
}

export async function requestWithdrawal(input: WithdrawalRequest): Promise<string> {
  const body = withdrawalRequestSchema.parse(input)
  const { data, error } = await client().functions.invoke('request-withdrawal', { body })
  if (error) throw await functionError(error, 'withdrawals_unavailable')
  return z.object({ status: z.string() }).loose().parse(data).status
}

export async function cancelWithdrawal(id: string): Promise<void> {
  const { error } = await client().rpc('cancel_my_withdrawal', { p_id: id })
  if (error) throw rpcError(error.message)
}

export function explorerTxUrl(signature: string, cluster = 'devnet'): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=${cluster}`
}

export function explorerAddressUrl(address: string, cluster = 'devnet'): string {
  return `https://explorer.solana.com/address/${address}?cluster=${cluster}`
}
