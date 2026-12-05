// Server-side custody helpers (TESTNET). docs/HYBRID-WALLET.md §3–4.
//
// Keys:
//   TREASURY_SECRET        treasury keypair (fee payer, holds swept funds)
//   DEPOSIT_MASTER_SECRET  HMAC key; deposit keypair = Ed25519 from
//                          HMAC-SHA256(secret, "prediq/deposit/v1/<user id>")
// Only public keys are stored. Testnet compromise — production needs KMS/MPC.
//
// SPL instructions are built by hand (classic Token program only, no
// Token-2022) so every byte that leaves the treasury is reviewable here.
import { Buffer } from 'node:buffer'
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from 'npm:@solana/web3.js@1'
import bs58 from 'npm:bs58@6'
import type { ServiceClient } from './user-auth.ts'

export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
)

export function rpcUrl(): string {
  return Deno.env.get('SOLANA_RPC_URL') ?? 'https://api.devnet.solana.com'
}

export function connection(): Connection {
  return new Connection(rpcUrl(), 'confirmed')
}

function parseSecretKey(raw: string): Keypair {
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed) as number[]))
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed))
}

export function treasuryKeypair(): Keypair {
  const raw = Deno.env.get('TREASURY_SECRET')
  if (!raw) throw new Error('missing TREASURY_SECRET')
  return parseSecretKey(raw)
}

export async function depositKeypair(userId: string): Promise<Keypair> {
  const secret = Deno.env.get('DEPOSIT_MASTER_SECRET')
  if (!secret || secret.length < 32) throw new Error('missing DEPOSIT_MASTER_SECRET')
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const seed = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`prediq/deposit/v1/${userId}`),
  )
  return Keypair.fromSeed(new Uint8Array(seed))
}

export function associatedTokenAddress(owner: PublicKey, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [owner.toBytes(), TOKEN_PROGRAM_ID.toBytes(), mint.toBytes()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0]
}

/** ATA program `CreateIdempotent` (instruction 1). */
export function createAtaIdempotentIx(
  payer: PublicKey,
  ata: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  })
}

/** Token program `TransferChecked` (instruction 12): amount u64 LE + decimals u8. */
export function transferCheckedIx(
  source: PublicKey,
  mint: PublicKey,
  destination: PublicKey,
  owner: PublicKey,
  amount: bigint,
  decimals: number,
): TransactionInstruction {
  const data = Buffer.alloc(10)
  data.writeUInt8(12, 0)
  data.writeBigUInt64LE(amount, 1)
  data.writeUInt8(decimals, 9)
  return new TransactionInstruction({
    programId: TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data,
  })
}

export interface AssetInfo {
  code: string
  mint: PublicKey
  decimals: number
}

/** The default asset from the DB (single source; setup-testnet writes the mint). */
export async function loadAsset(db: ServiceClient): Promise<AssetInfo> {
  const { data: cfg } = await db
    .from('app_config')
    .select('value')
    .eq('key', 'default_asset')
    .maybeSingle()
  const code = typeof cfg?.value === 'string' ? cfg.value : 'TUSDC'
  const { data: asset, error } = await db
    .from('assets')
    .select('code, mint, decimals, kind')
    .eq('code', code)
    .maybeSingle()
  if (error || !asset || asset.kind !== 'onchain' || !asset.mint) {
    throw new Error('asset_not_configured')
  }
  return { code: asset.code, mint: new PublicKey(asset.mint), decimals: asset.decimals }
}

export async function configNumber(
  db: ServiceClient,
  key: string,
  fallback: number,
): Promise<number> {
  const { data } = await db.from('app_config').select('value').eq('key', key).maybeSingle()
  return typeof data?.value === 'number' ? data.value : fallback
}

/**
 * Token balance of a classic-SPL account for the expected mint. Returns 0n when
 * the account does not exist; throws if it exists with a wrong mint/program.
 */
export async function tokenBalance(
  conn: Connection,
  account: PublicKey,
  mint: PublicKey,
): Promise<bigint> {
  const info = await conn.getParsedAccountInfo(account, 'confirmed')
  if (!info.value) return 0n
  if (!info.value.owner.equals(TOKEN_PROGRAM_ID)) throw new Error('wrong_token_program')
  const data = info.value.data
  if (!('parsed' in data)) throw new Error('unparsed_token_account')
  const parsed = data.parsed as { info?: { mint?: string; tokenAmount?: { amount?: string } } }
  if (parsed.info?.mint !== mint.toBase58()) throw new Error('wrong_mint')
  return BigInt(parsed.info?.tokenAmount?.amount ?? '0')
}

export interface SignedTx {
  signature: string
  raw: string
  lastValidBlockHeight: number
}

/** Builds and signs; nothing is sent. The caller persists before sending. */
export async function buildSigned(
  conn: Connection,
  feePayer: Keypair,
  signers: Keypair[],
  ixs: TransactionInstruction[],
): Promise<SignedTx> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('finalized')
  const tx = new Transaction({ feePayer: feePayer.publicKey, blockhash, lastValidBlockHeight })
  tx.add(...ixs)
  tx.sign(feePayer, ...signers.filter((s) => !s.publicKey.equals(feePayer.publicKey)))
  if (!tx.signature) throw new Error('unsigned')
  return {
    signature: bs58.encode(tx.signature),
    raw: Buffer.from(tx.serialize()).toString('base64'),
    lastValidBlockHeight,
  }
}

/** Re-broadcasting the SAME signed bytes is idempotent on-chain. */
export async function sendRaw(conn: Connection, rawBase64: string): Promise<void> {
  await conn.sendRawTransaction(Buffer.from(rawBase64, 'base64'), {
    skipPreflight: false,
    maxRetries: 3,
  })
}

export type ChainOutcome =
  | { kind: 'finalized' }
  | { kind: 'failed'; error: string }
  | { kind: 'pending' }
  | { kind: 'expired' }
  | { kind: 'unknown' }

/**
 * Where does a stored signature stand? `expired` is only returned when the
 * signature is unknown AND the finalized block height is past its
 * lastValidBlockHeight — then the transaction can never land.
 */
export async function signatureOutcome(
  conn: Connection,
  signature: string,
  lastValidBlockHeight: number | null,
): Promise<ChainOutcome> {
  // Height FIRST, status second. If the finalized height is already past
  // lastValidBlockHeight, every block that could hold this transaction is
  // final before we ask for the status — so "not found" really means "never
  // lands". The other order races: the tx could land between the two calls
  // and be declared expired (refund) although it paid out.
  const finalizedHeight =
    lastValidBlockHeight === null ? null : await conn.getBlockHeight('finalized')
  const { value } = await conn.getSignatureStatuses([signature], { searchTransactionHistory: true })
  const status = value[0]
  if (status) {
    if (status.err) return { kind: 'failed', error: JSON.stringify(status.err).slice(0, 200) }
    if (status.confirmationStatus === 'finalized') return { kind: 'finalized' }
    return { kind: 'pending' }
  }
  if (lastValidBlockHeight === null || finalizedHeight === null) return { kind: 'unknown' }
  return finalizedHeight > lastValidBlockHeight ? { kind: 'expired' } : { kind: 'unknown' }
}

/** Polls until the signature reaches `level` (or fails / times out). Never re-sends. */
export async function waitForSignature(
  conn: Connection,
  signature: string,
  level: 'confirmed' | 'finalized',
  timeoutMs: number,
): Promise<'reached' | 'failed' | 'timeout'> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const { value } = await conn.getSignatureStatuses([signature])
    const status = value[0]
    if (status?.err) return 'failed'
    if (
      status?.confirmationStatus === 'finalized' ||
      (level === 'confirmed' && status?.confirmationStatus === 'confirmed')
    ) {
      return 'reached'
    }
    await new Promise((r) => setTimeout(r, 1500))
  }
  return 'timeout'
}

/** Ed25519 on-curve check: refuses PDAs/off-curve addresses as payout targets. */
export function isWalletAddress(address: string): boolean {
  try {
    return PublicKey.isOnCurve(new PublicKey(address).toBytes())
  } catch {
    return false
  }
}
