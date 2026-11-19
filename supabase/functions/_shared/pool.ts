// Shared on-chain helpers for the `league_pool` program (Devnet, server-side).
//
// The settlement-authority keypair lives ONLY in edge functions (never the
// browser). This module centralises its loading, the connection, the program id
// and the PDA derivations so the co-sign / verify / lifecycle / settle functions
// agree byte for byte. PDAs are derived from the DB league UUID (deterministic);
// the stored on_chain_address is only a flag — the seed is the source of truth.
import { Connection, Keypair, PublicKey } from 'npm:@solana/web3.js@1'
import bs58 from 'npm:bs58@6'

const DEFAULT_PROGRAM_ID = 'AuyW4yHoXnjGPgfzF9pUSfFHeqoCDnxmN1cFbZNxtvAj'
const enc = new TextEncoder()

/** Anchor global instruction discriminators = sha256("global:<name>")[..8]. */
export const DISC = {
  createLeague: new Uint8Array([129, 229, 70, 201, 64, 57, 180, 164]),
  lockLeague: new Uint8Array([206, 248, 63, 229, 63, 42, 14, 228]),
  settleLeague: new Uint8Array([6, 184, 50, 177, 242, 79, 74, 141]),
  cancelLeague: new Uint8Array([64, 102, 88, 102, 21, 206, 58, 170]),
} as const

export function programId(): PublicKey {
  return new PublicKey(Deno.env.get('POOL_PROGRAM_ID') ?? DEFAULT_PROGRAM_ID)
}

export function rpcUrl(): string {
  return Deno.env.get('SOLANA_RPC_URL') ?? 'https://api.devnet.solana.com'
}

export function connection(): Connection {
  return new Connection(rpcUrl(), 'confirmed')
}

/**
 * Parse the settlement-authority secret: a base58 (64-byte) string or a JSON
 * `[n,n,…]` array (an `id.json`). Throws if the env var is missing/malformed —
 * callers turn that into a generic 500 so the key never surfaces in a response.
 */
export function loadAuthority(): Keypair {
  const raw = Deno.env.get('SETTLEMENT_AUTHORITY_SECRET')
  if (!raw) throw new Error('missing SETTLEMENT_AUTHORITY_SECRET')
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(trimmed) as number[]))
  }
  return Keypair.fromSecretKey(bs58.decode(trimmed))
}

/** DB league UUID → the 16 seed bytes used for the League PDA. */
export function leagueIdToSeed(uuid: string): Uint8Array {
  const hex = uuid.replace(/-/g, '')
  if (hex.length !== 32) throw new Error('invalid league UUID')
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i++) bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return bytes
}

export function leaguePda(leagueId: string, pid = programId()): PublicKey {
  return PublicKey.findProgramAddressSync([enc.encode('league'), leagueIdToSeed(leagueId)], pid)[0]
}

export function memberPda(league: PublicKey, owner: PublicKey, pid = programId()): PublicKey {
  return PublicKey.findProgramAddressSync(
    [enc.encode('member'), league.toBuffer(), owner.toBuffer()],
    pid,
  )[0]
}

// ---------------------------------------------------------- account decoding

/** Decoded on-chain League account fields the server needs. */
export interface DecodedLeague {
  authority: PublicKey
  creator: PublicKey
  buyIn: bigint
  totalPool: bigint
  memberCount: number
  maxMembers: number
  joinDeadline: bigint
  state: 'open' | 'locked' | 'settled' | 'cancelled'
  payoutSplits: number[]
  leagueId: Uint8Array
}

const STATE_BY_INDEX = ['open', 'locked', 'settled', 'cancelled'] as const

/** Decode a raw League account buffer (mirrors programs/league_pool/src/lib.rs). */
export function decodeLeague(data: Uint8Array): DecodedLeague {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let o = 8 // account discriminator
  const readPk = () => {
    const pk = new PublicKey(data.subarray(o, o + 32))
    o += 32
    return pk
  }
  const authority = readPk()
  const creator = readPk()
  readPk() // mint
  readPk() // vault
  const buyIn = view.getBigUint64(o, true)
  o += 8
  const totalPool = view.getBigUint64(o, true)
  o += 8
  const memberCount = view.getUint32(o, true)
  o += 4
  const maxMembers = view.getUint32(o, true)
  o += 4
  const joinDeadline = view.getBigInt64(o, true)
  o += 8
  const stateIdx = view.getUint8(o)
  o += 1
  const splitsLen = view.getUint32(o, true)
  o += 4
  const payoutSplits: number[] = []
  for (let i = 0; i < splitsLen; i++) {
    payoutSplits.push(view.getUint16(o, true))
    o += 2
  }
  o += 1 // winners_count
  const leagueId = data.subarray(o, o + 16)
  return {
    authority,
    creator,
    buyIn,
    totalPool,
    memberCount,
    maxMembers,
    joinDeadline,
    state: STATE_BY_INDEX[stateIdx] ?? 'open',
    payoutSplits,
    leagueId,
  }
}

/** Decoded Member account: what verify-paid-join needs to gate the DB write. */
export interface DecodedMember {
  league: PublicKey
  owner: PublicKey
  buyInPaid: bigint
}

export function decodeMember(data: Uint8Array): DecodedMember {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let o = 8
  const league = new PublicKey(data.subarray(o, o + 32))
  o += 32
  const owner = new PublicKey(data.subarray(o, o + 32))
  o += 32
  const buyInPaid = view.getBigUint64(o, true)
  return { league, owner, buyInPaid }
}
