#!/usr/bin/env node
// Real Devnet smoke test for the paid league lifecycle.
// Uses ephemeral users funded from the configured local payer. DEVNET ONLY.
import fs from 'node:fs'
import crypto from 'node:crypto'
import anchor from '@coral-xyz/anchor'

const { BN } = anchor
import { createRequire } from 'node:module'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  getAccount,
  getAssociatedTokenAddress,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import { Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction } from '@solana/web3.js'

const require = createRequire(import.meta.url)
const idl = require('../target/idl/league_pool.json')
const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com'
const PROGRAM_ID = new PublicKey(
  process.env.POOL_PROGRAM_ID ?? 'GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq',
)
const ONE_USDC = 1_000_000

function envValue(path, key) {
  const line = fs
    .readFileSync(path, 'utf8')
    .split('\n')
    .find((entry) => entry.startsWith(`${key}=`))
  return line?.slice(key.length + 1)
}

function loadKeypair(path) {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path, 'utf8'))))
}

function loadAuthority() {
  const raw = envValue('../../supabase/functions/.env', 'SETTLEMENT_AUTHORITY_SECRET')
  if (!raw) throw new Error('SETTLEMENT_AUTHORITY_SECRET missing in supabase/functions/.env')
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)))
}

function pda(program, seed, ...keys) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from(seed), ...keys.map((key) => key.toBuffer())],
    program.programId,
  )[0]
}

function leaguePda(program, leagueId) {
  return PublicKey.findProgramAddressSync([Buffer.from('league'), leagueId], program.programId)[0]
}

async function transferSol(connection, payer, recipient, lamports = 50_000_000) {
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient, lamports }),
  )
  const signature = await connection.sendTransaction(tx, [payer])
  await connection.confirmTransaction(signature, 'confirmed')
}

async function main() {
  const payer = loadKeypair('/Users/oliver/.config/solana/id.json')
  const authority = loadAuthority()
  const mintRaw = envValue('../../apps/web/.env', 'VITE_USDC_MINT')
  if (!mintRaw) throw new Error('VITE_USDC_MINT missing in apps/web/.env')
  const mint = new PublicKey(mintRaw)
  const connection = new anchor.web3.Connection(RPC, 'confirmed')
  const [programAccount, payerLamports] = await Promise.all([
    connection.getAccountInfo(PROGRAM_ID),
    connection.getBalance(payer.publicKey, 'confirmed'),
  ])
  if (!programAccount?.executable) {
    throw new Error(`Program ${PROGRAM_ID.toBase58()} is not executable on ${RPC}`)
  }
  const minimumLamports = 45_000_000
  if (payerLamports < minimumLamports) {
    throw new Error(
      `Devnet smoke needs at least ${minimumLamports / 1e9} SOL on ${payer.publicKey.toBase58()} ` +
        `(current: ${payerLamports / 1e9} SOL). Fund this payer and retry.`,
    )
  }
  const provider = new anchor.AnchorProvider(connection, new anchor.Wallet(payer), {
    commitment: 'confirmed',
  })
  anchor.setProvider(provider)
  idl.address = PROGRAM_ID.toBase58()
  const program = new anchor.Program(idl, provider)

  const users = [Keypair.generate(), Keypair.generate(), Keypair.generate()]
  const tokenAccounts = []
  for (const user of users) {
    await transferSol(connection, payer, user.publicKey)
    const token = await getOrCreateAssociatedTokenAccount(connection, payer, mint, user.publicKey)
    await mintTo(connection, payer, mint, token.address, payer, 100 * ONE_USDC)
    tokenAccounts.push(token.address)
  }

  async function createLeague() {
    const leagueId = crypto.randomBytes(16)
    const league = leaguePda(program, leagueId)
    const vault = pda(program, 'vault', league)
    await program.methods
      .createLeague({
        leagueId: Array.from(leagueId),
        buyIn: new BN(ONE_USDC),
        payoutSplits: [5000, 3000, 2000],
        joinDeadline: new BN(Math.floor(Date.now() / 1000) + 3600),
        maxMembers: 3,
      })
      .accounts({
        league,
        vault,
        mint,
        creator: users[0].publicKey,
        settlementAuthority: authority.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([users[0], authority])
      .rpc()
    return { league, vault }
  }

  async function join(league, user, token) {
    const member = pda(program, 'member', league, user.publicKey)
    const vault = pda(program, 'vault', league)
    await program.methods
      .joinLeague()
      .accounts({
        league,
        vault,
        member,
        userToken: token,
        user: user.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([user])
      .rpc()
    return member
  }

  const happy = await createLeague()
  const members = []
  for (let i = 0; i < users.length; i++)
    members.push(await join(happy.league, users[i], tokenAccounts[i]))
  await program.methods
    .lockLeague()
    .accounts({ league: happy.league, authority: authority.publicKey })
    .signers([authority])
    .rpc()
  await program.methods
    .settleLeague(users.map((user) => user.publicKey))
    .accounts({ league: happy.league, authority: authority.publicKey })
    .remainingAccounts(
      members.map((member) => ({ pubkey: member, isWritable: true, isSigner: false })),
    )
    .signers([authority])
    .rpc()
  for (let i = 0; i < users.length; i++) {
    await program.methods
      .claimWinnings()
      .accounts({
        league: happy.league,
        vault: happy.vault,
        member: members[i],
        ownerToken: await getAssociatedTokenAddress(mint, users[i].publicKey),
        mint,
        owner: users[i].publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([users[i]])
      .rpc()
  }
  const happyVault = await getAccount(connection, happy.vault)
  if (happyVault.amount !== 0n) throw new Error(`happy vault not empty: ${happyVault.amount}`)

  const refund = await createLeague()
  const refundMember = await join(refund.league, users[0], tokenAccounts[0])
  await program.methods
    .cancelLeague()
    .accounts({ league: refund.league, authority: authority.publicKey })
    .signers([authority])
    .rpc()
  await program.methods
    .claimRefund()
    .accounts({
      league: refund.league,
      vault: refund.vault,
      member: refundMember,
      ownerToken: tokenAccounts[0],
      mint,
      owner: users[0].publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    })
    .signers([users[0]])
    .rpc()
  const refundVault = await getAccount(connection, refund.vault)
  if (refundVault.amount !== 0n) throw new Error(`refund vault not empty: ${refundVault.amount}`)

  console.log(`Devnet smoke passed on ${PROGRAM_ID.toBase58()}`)
  console.log('create → 3 joins → lock → settle → 3 claims: PASS')
  console.log('create → join → cancel → refund: PASS')
}

main()
  .then(() => {
    // Anchor may leave a websocket/RPC retry handle alive after the final RPC.
    // Exit explicitly so a completed smoke test cannot be flipped to failure by
    // a late public-devnet 429.
    process.exit(0)
  })
  .catch((error) => {
    console.error(error)
    process.exit(1)
  })
