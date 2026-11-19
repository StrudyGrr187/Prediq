#!/usr/bin/env node
// Devnet test-setup for the paid prize-pool flow (Phase 3.1). DEVNET ONLY.
//
// Subcommands:
//   gen-authority                 Generate + fund a settlement-authority keypair.
//                                 Prints SETTLEMENT_AUTHORITY_SECRET (base58) and
//                                 VITE_SETTLEMENT_AUTHORITY (pubkey) for your env.
//   create-mint                   Create a 6-decimal test USDC mint (payer = your
//                                 default Solana keypair = mint authority).
//                                 Prints the mint for VITE_USDC_MINT.
//   fund <mint> <addr[,addr...]>  Airdrop ~1 SOL + mint 100 test-USDC to each
//                                 wallet address (their ATA is created on demand).
//
// Uses your local Solana keypair (~/.config/solana/id.json or $SOLANA_KEYPAIR)
// as payer + mint authority. Run: `node scripts/devnet-setup.mjs <cmd> ...`.
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
} from '@solana/web3.js'
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from '@solana/spl-token'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com'
const DECIMALS = 6
const USDC = (n) => n * 10 ** DECIMALS

function loadPayer() {
  const path = process.env.SOLANA_KEYPAIR ?? join(homedir(), '.config', 'solana', 'id.json')
  const secret = Uint8Array.from(JSON.parse(readFileSync(path, 'utf8')))
  return Keypair.fromSecretKey(secret)
}

async function airdrop(conn, pubkey, sol) {
  try {
    const sig = await conn.requestAirdrop(pubkey, sol * LAMPORTS_PER_SOL)
    await conn.confirmTransaction(sig, 'confirmed')
    console.log(`  airdropped ${sol} SOL to ${pubkey.toBase58()}`)
  } catch (e) {
    console.warn(`  airdrop failed for ${pubkey.toBase58()} (rate limit?): ${e.message}`)
  }
}

async function genAuthority(conn) {
  const kp = Keypair.generate()
  await airdrop(conn, kp.publicKey, 1)
  console.log('\nSettlement authority generated:')
  console.log('  VITE_SETTLEMENT_AUTHORITY =', kp.publicKey.toBase58())
  // JSON-array secret form (loadAuthority in supabase/functions/_shared/pool.ts
  // accepts this as well as base58) — avoids an extra dependency here.
  console.log('  SETTLEMENT_AUTHORITY_SECRET =', JSON.stringify(Array.from(kp.secretKey)))
  console.log('\nPut the pubkey in the web .env and the secret in the functions .env.')
}

async function createTestMint(conn, payer) {
  const mint = await createMint(conn, payer, payer.publicKey, null, DECIMALS)
  console.log('\nTest USDC mint created:')
  console.log('  VITE_USDC_MINT =', mint.toBase58())
  console.log('  (mint authority = your local keypair)')
}

async function fund(conn, payer, mintStr, addrsStr) {
  const mint = new PublicKey(mintStr)
  const addrs = addrsStr.split(',').map((s) => new PublicKey(s.trim()))
  for (const owner of addrs) {
    console.log(`\nFunding ${owner.toBase58()}:`)
    await airdrop(conn, owner, 1)
    const ata = await getOrCreateAssociatedTokenAccount(conn, payer, mint, owner)
    await mintTo(conn, payer, mint, ata.address, payer, USDC(100))
    console.log(`  minted 100 test-USDC → ${ata.address.toBase58()}`)
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2)
  const conn = new Connection(RPC, 'confirmed')
  const payer = loadPayer()
  console.log(`RPC: ${RPC}\nPayer: ${payer.publicKey.toBase58()}`)

  switch (cmd) {
    case 'gen-authority':
      return genAuthority(conn)
    case 'create-mint':
      return createTestMint(conn, payer)
    case 'fund':
      if (args.length < 2) throw new Error('usage: fund <mint> <addr[,addr...]>')
      return fund(conn, payer, args[0], args[1])
    default:
      console.log('\nUsage: node scripts/devnet-setup.mjs <gen-authority|create-mint|fund>')
      process.exit(1)
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
