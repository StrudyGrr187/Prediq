/**
 * On-chain prize-pool client for the `league_pool` Anchor program (Devnet only).
 *
 * Instructions are built by hand (discriminator + Borsh args) rather than via a
 * generated IDL client, so the web bundle carries no Anchor runtime. The
 * discriminators are Anchor's `sha256("global:<ix>")[..8]` and the account
 * layouts mirror programs/league_pool/src/lib.rs exactly — kept in sync there.
 *
 * DB follows the chain: callers confirm the tx here, THEN record it in Postgres
 * (confirm_paid_join / record_claim). No optimistic paid membership.
 */
import {
  Connection,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  type TransactionSignature,
} from '@solana/web3.js'
import {
  getAssociatedTokenAddressSync,
  getAccount,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TokenAccountNotFoundError,
} from '@solana/spl-token'
import {
  chainLeagueStateSchema,
  memberClaimSchema,
  poolInfoSchema,
  PAID_JOIN_WINDOW_SECONDS,
  type ChainLeagueState,
  type MemberClaim,
  type PoolInfo,
} from '@prediq/shared'
import { useWalletStore } from '@/stores/wallet'
import { cosignCreateLeague } from './leagues'

// ------------------------------------------------------------------ config

const DEFAULT_PROGRAM_ID = 'GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq'
const DEFAULT_USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'
const DEFAULT_RPC = 'https://api.devnet.solana.com'

export const POOL_PROGRAM_ID = new PublicKey(
  import.meta.env.VITE_POOL_PROGRAM_ID ?? DEFAULT_PROGRAM_ID,
)
export const USDC_MINT = new PublicKey(import.meta.env.VITE_USDC_MINT ?? DEFAULT_USDC_MINT)

/**
 * The settlement-authority PUBLIC key (never the secret — that lives only in the
 * edge function). The client needs it as the co-signer account on the create tx.
 * Absent config makes paid-league creation unavailable rather than silently broken.
 */
const AUTHORITY_ADDRESS = import.meta.env.VITE_SETTLEMENT_AUTHORITY as string | undefined
export const SETTLEMENT_AUTHORITY: PublicKey | null = AUTHORITY_ADDRESS
  ? new PublicKey(AUTHORITY_ADDRESS)
  : null

export const connection = new Connection(
  import.meta.env.VITE_SOLANA_RPC_URL ?? DEFAULT_RPC,
  'confirmed',
)

/** Circle's devnet USDC faucet. Shown in the buy-in sheet when a user is short. */
export const USDC_FAUCET_URL = 'https://faucet.circle.com/'

// Anchor global instruction discriminators = sha256("global:<name>")[..8].
const DISC = {
  createLeague: Uint8Array.from([129, 229, 70, 201, 64, 57, 180, 164]),
  joinLeague: Uint8Array.from([32, 4, 179, 25, 65, 34, 15, 127]),
  claimWinnings: Uint8Array.from([161, 215, 24, 59, 14, 236, 242, 221]),
  claimRefund: Uint8Array.from([15, 16, 30, 161, 255, 228, 97, 60]),
} as const

const enc = new TextEncoder()

// ------------------------------------------------------------------- PDAs

export function leaguePda(leagueIdBytes: Uint8Array): PublicKey {
  return PublicKey.findProgramAddressSync([enc.encode('league'), leagueIdBytes], POOL_PROGRAM_ID)[0]
}

export function vaultPda(league: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode('vault'), league.toBuffer()],
    POOL_PROGRAM_ID,
  )[0]
}

export function memberPda(league: PublicKey, owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode('member'), league.toBuffer(), owner.toBuffer()],
    POOL_PROGRAM_ID,
  )[0]
}

/** DB league UUID → the 16 seed bytes used for the League PDA. */
export function leagueIdToSeed(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '')
  if (hex.length !== 32) throw new Error('Invalid league UUID')
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

// ------------------------------------------------------------ instructions

function joinLeagueIx(league: PublicKey, user: PublicKey): TransactionInstruction {
  const vault = vaultPda(league)
  const member = memberPda(league, user)
  const userToken = getAssociatedTokenAddressSync(USDC_MINT, user)
  return new TransactionInstruction({
    programId: POOL_PROGRAM_ID,
    keys: [
      { pubkey: league, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: member, isSigner: false, isWritable: true },
      { pubkey: userToken, isSigner: false, isWritable: true },
      { pubkey: user, isSigner: true, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(DISC.joinLeague),
  })
}

/** Borsh-encode `create_league(CreateLeagueArgs)`: disc + args (see lib.rs). */
function encodeCreateArgs(
  leagueIdBytes: Uint8Array,
  buyIn: number,
  payoutSplits: number[],
  joinDeadlineUnix: number,
  maxMembers: number,
): Uint8Array {
  const size = 8 + 16 + 8 + (4 + payoutSplits.length * 2) + 8 + 4
  const buf = new Uint8Array(size)
  const view = new DataView(buf.buffer)
  buf.set(DISC.createLeague, 0)
  let o = 8
  buf.set(leagueIdBytes, o)
  o += 16
  view.setBigUint64(o, BigInt(buyIn), true)
  o += 8
  view.setUint32(o, payoutSplits.length, true)
  o += 4
  for (const bps of payoutSplits) {
    view.setUint16(o, bps, true)
    o += 2
  }
  view.setBigInt64(o, BigInt(joinDeadlineUnix), true)
  o += 8
  view.setUint32(o, maxMembers, true)
  return buf
}

/** Build the unsigned `create_league` instruction (creator pays rent). */
function createLeagueIx(
  leagueIdBytes: Uint8Array,
  creator: PublicKey,
  authority: PublicKey,
  buyIn: number,
  payoutSplits: number[],
  joinDeadlineUnix: number,
  maxMembers: number,
): TransactionInstruction {
  const league = leaguePda(leagueIdBytes)
  const vault = vaultPda(league)
  return new TransactionInstruction({
    programId: POOL_PROGRAM_ID,
    keys: [
      { pubkey: league, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: creator, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(
      encodeCreateArgs(leagueIdBytes, buyIn, payoutSplits, joinDeadlineUnix, maxMembers),
    ),
  })
}

function claimIx(
  league: PublicKey,
  owner: PublicKey,
  discriminator: Uint8Array,
): TransactionInstruction {
  const vault = vaultPda(league)
  const member = memberPda(league, owner)
  const ownerToken = getAssociatedTokenAddressSync(USDC_MINT, owner)
  return new TransactionInstruction({
    programId: POOL_PROGRAM_ID,
    keys: [
      { pubkey: league, isSigner: false, isWritable: false },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: member, isSigner: false, isWritable: true },
      { pubkey: ownerToken, isSigner: false, isWritable: true },
      { pubkey: USDC_MINT, isSigner: false, isWritable: false },
      { pubkey: owner, isSigner: true, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(discriminator),
  })
}

// --------------------------------------------------------------- tx flows

/** Fires once the wallet has returned a signature (user approved), before the
 * cluster confirmation — lets the UI switch from "signing" to "confirming". */
export type OnSent = (signature: TransactionSignature) => void

async function sendAndConfirm(
  ix: TransactionInstruction,
  onSent?: OnSent,
): Promise<TransactionSignature> {
  const wallet = useWalletStore()
  if (!wallet.publicKey) throw new PoolTxError('no_wallet')
  const feePayer = new PublicKey(wallet.publicKey)
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash()
  const tx = new Transaction({ feePayer, blockhash, lastValidBlockHeight }).add(ix)
  const signature = await wallet.sendTransaction(tx, connection)
  onSent?.(signature)
  const result = await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    'confirmed',
  )
  if (result.value.err) throw new PoolTxError('confirm_failed')
  return signature
}

/** The join-window deadline (unix seconds) a new paid league is created with.
 * The wizard stores this exact value on the DB row so the co-sign verification
 * can match it byte for byte. */
export function computeJoinDeadlineUnix(): number {
  return Math.floor(Date.now() / 1000) + PAID_JOIN_WINDOW_SECONDS
}

/** Phases the create flow drives the wallet-confirmation sheet through. */
export type CreatePhase = 'awaiting_wallet' | 'confirming'

export interface CreatePaidLeagueParams {
  leagueId: string
  buyIn: number
  payoutSplits: number[]
  joinDeadlineUnix: number
  maxMembers: number
}

export interface CreatedOnChain {
  signature: TransactionSignature
  onChainAddress: string
}

/**
 * Create a paid league's escrow on-chain with the authority's double signature.
 * Flow: build the unsigned create tx (fee-payer = creator, fresh blockhash) →
 * the edge function VERIFIES + adds the authority's partial signature → the
 * wallet signs → broadcast + confirm. The authority key never touches the client.
 */
export async function createPaidLeagueOnChain(
  params: CreatePaidLeagueParams,
  onPhase?: (phase: CreatePhase) => void,
): Promise<CreatedOnChain> {
  const wallet = useWalletStore()
  if (!wallet.publicKey) throw new PoolTxError('no_wallet')
  if (!SETTLEMENT_AUTHORITY) {
    throw new PoolTxError('unknown', 'VITE_SETTLEMENT_AUTHORITY not configured')
  }
  const creator = new PublicKey(wallet.publicKey)
  const leagueIdBytes = leagueIdToSeed(params.leagueId)
  const league = leaguePda(leagueIdBytes)

  const ix = createLeagueIx(
    leagueIdBytes,
    creator,
    SETTLEMENT_AUTHORITY,
    params.buyIn,
    params.payoutSplits,
    params.joinDeadlineUnix,
    params.maxMembers,
  )

  // Fresh blockhash IMMEDIATELY before co-sign (~60-90s expiry window).
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash()
  const tx = new Transaction({ feePayer: creator, blockhash, lastValidBlockHeight }).add(ix)
  const unsigned = tx
    .serialize({ requireAllSignatures: false, verifySignatures: false })
    .toString('base64')

  // Authority co-signs server-side (verifies the ix byte for byte before signing).
  const cosignedB64 = await cosignCreateLeague(params.leagueId, unsigned)
  const cosigned = Transaction.from(Buffer.from(cosignedB64, 'base64'))

  onPhase?.('awaiting_wallet')
  const signed = await wallet.signTransaction(cosigned)

  onPhase?.('confirming')
  const signature = await connection.sendRawTransaction(signed.serialize())
  const result = await connection.confirmTransaction(
    { signature, blockhash, lastValidBlockHeight },
    'confirmed',
  )
  if (result.value.err) throw new PoolTxError('confirm_failed')

  return { signature, onChainAddress: league.toBase58() }
}

/** Pay the buy-in into the vault + create the Member PDA. Returns the tx sig. */
export async function joinPaidLeague(
  leagueId: string,
  onSent?: OnSent,
): Promise<TransactionSignature> {
  const wallet = useWalletStore()
  if (!wallet.publicKey) throw new PoolTxError('no_wallet')
  const owner = new PublicKey(wallet.publicKey)
  const league = leaguePda(leagueIdToSeed(leagueId))
  return sendAndConfirm(joinLeagueIx(league, owner), onSent)
}

/** Withdraw settled winnings. */
export async function claimWinnings(
  leagueId: string,
  onSent?: OnSent,
): Promise<TransactionSignature> {
  const wallet = useWalletStore()
  if (!wallet.publicKey) throw new PoolTxError('no_wallet')
  const owner = new PublicKey(wallet.publicKey)
  const league = leaguePda(leagueIdToSeed(leagueId))
  return sendAndConfirm(claimIx(league, owner, DISC.claimWinnings), onSent)
}

/** Reclaim the buy-in from a cancelled league. */
export async function claimRefund(
  leagueId: string,
  onSent?: OnSent,
): Promise<TransactionSignature> {
  const wallet = useWalletStore()
  if (!wallet.publicKey) throw new PoolTxError('no_wallet')
  const owner = new PublicKey(wallet.publicKey)
  const league = leaguePda(leagueIdToSeed(leagueId))
  return sendAndConfirm(claimIx(league, owner, DISC.claimRefund), onSent)
}

// ----------------------------------------------------------------- reads

const STATE_BY_INDEX: ChainLeagueState[] = ['open', 'locked', 'settled', 'cancelled']

/** Read + decode the on-chain League account. Null if it doesn't exist yet. */
export async function readPoolInfo(leagueId: string): Promise<PoolInfo | null> {
  const league = leaguePda(leagueIdToSeed(leagueId))
  const acc = await connection.getAccountInfo(league)
  if (!acc) return null
  const view = new DataView(acc.data.buffer, acc.data.byteOffset, acc.data.byteLength)
  let o = 8 // skip account discriminator
  const readPk = () => {
    const pk = new PublicKey(acc.data.subarray(o, o + 32))
    o += 32
    return pk
  }
  const readU64 = () => {
    const v = view.getBigUint64(o, true)
    o += 8
    return Number(v)
  }
  const readU32 = () => {
    const v = view.getUint32(o, true)
    o += 4
    return v
  }

  readPk() // authority
  readPk() // creator
  const mint = readPk()
  readPk() // vault
  const buyIn = readU64()
  const totalPool = readU64()
  const memberCount = readU32()
  const maxMembers = readU32()
  o += 8 // join_deadline (i64) — not needed for the panel
  const stateIdx = view.getUint8(o)
  o += 1
  const splitsLen = readU32()
  const payoutSplits: number[] = []
  for (let i = 0; i < splitsLen; i++) {
    payoutSplits.push(view.getUint16(o, true))
    o += 2
  }

  return poolInfoSchema.parse({
    onChainAddress: league.toBase58(),
    mint: mint.toBase58(),
    buyIn,
    totalPool,
    memberCount,
    maxMembers,
    state: chainLeagueStateSchema.parse(STATE_BY_INDEX[stateIdx] ?? 'open'),
    payoutSplits,
  })
}

/** Read the caller's Member PDA claim position. Null if they never joined. */
export async function readMemberClaim(
  leagueId: string,
  owner: string,
): Promise<MemberClaim | null> {
  const league = leaguePda(leagueIdToSeed(leagueId))
  const member = memberPda(league, new PublicKey(owner))
  const acc = await connection.getAccountInfo(member)
  if (!acc) return null
  const view = new DataView(acc.data.buffer, acc.data.byteOffset, acc.data.byteLength)
  let o = 8 + 32 + 32 // disc + league + owner
  const buyInPaid = Number(view.getBigUint64(o, true))
  o += 8
  const claimableAmount = Number(view.getBigUint64(o, true))
  o += 8
  const claimed = view.getUint8(o) === 1
  return memberClaimSchema.parse({ buyInPaid, claimableAmount, claimed })
}

/** Current USDC balance (base units) of the caller's ATA — for the "genug?" hint. */
export async function readUsdcBalance(owner: string): Promise<number> {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, new PublicKey(owner))
  try {
    const account = await getAccount(connection, ata)
    return Number(account.amount)
  } catch (e) {
    if (e instanceof TokenAccountNotFoundError) return 0
    throw e
  }
}

// ---------------------------------------------------------------- errors

export type PoolTxCode =
  | 'no_wallet'
  | 'wallet_mismatch'
  | 'user_rejected'
  | 'insufficient_funds'
  | 'confirm_failed'
  | 'unknown'

/** Wraps wallet/chain failures with a stable code the UI maps to German copy. */
export class PoolTxError extends Error {
  readonly code: PoolTxCode
  constructor(code: PoolTxCode, message?: string) {
    super(message ?? code)
    this.name = 'PoolTxError'
    this.code = code
  }
}

/** Classify a thrown wallet/RPC error into a PoolTxCode. */
export function classifyTxError(e: unknown): PoolTxCode {
  if (e instanceof PoolTxError) return e.code
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase()
  if (msg.includes('wallet_mismatch')) return 'wallet_mismatch'
  if (
    msg.includes('user rejected') ||
    msg.includes('rejected the request') ||
    msg.includes('cancelled')
  )
    return 'user_rejected'
  if (msg.includes('insufficient') || msg.includes('0x1') || msg.includes('debit an account'))
    return 'insufficient_funds'
  return 'unknown'
}
