#!/usr/bin/env node
// Prediq testnet setup (Phase 7 hybrid wallet). DEVNET ONLY. Idempotent.
//
//   pnpm testnet:setup [--admin <email>] [--functions-url <url>] [--db-url <url>] [--write-env]
//   pnpm testnet:fund <wallet> [amount]     mint test-USDC to any wallet (deposit tests)
//
// What `setup` does:
//   1. Loads or creates .secrets/testnet.json (gitignored, chmod 600): treasury
//      keypair, deposit master secret. Never printed.
//   2. Funds the treasury with devnet SOL (airdrop; falls back to your local
//      Solana keypair) — the treasury pays all fees and rent.
//   3. Creates the 6-decimal TUSDC mint (authority = treasury) and mints a
//      1 000 000 TUSDC float to the treasury token account.
//   4. Writes the mint + treasury address into the DB, stores the functions URL
//      and CRON_SECRET in Supabase Vault (pg_cron reads them), and optionally
//      makes <email> an admin.
//   5. With --write-env: appends missing keys to supabase/functions/.env.
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from '@solana/web3.js'
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const STATE_PATH = join(ROOT, '.secrets', 'testnet.json')
const FUNCTIONS_ENV = join(ROOT, 'supabase', 'functions', '.env')
const RPC = process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com'
const DECIMALS = 6
const FLOAT = 1_000_000n * 10n ** BigInt(DECIMALS)

function arg(name, fallback = null) {
  const i = process.argv.indexOf(name)
  return i > -1 ? process.argv[i + 1] : fallback
}

function readEnvFile(path) {
  if (!existsSync(path)) return {}
  const out = {}
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, '')
  }
  return out
}

function loadState() {
  if (existsSync(STATE_PATH)) return JSON.parse(readFileSync(STATE_PATH, 'utf8'))
  return {}
}

function saveState(state) {
  mkdirSync(dirname(STATE_PATH), { recursive: true })
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2))
  chmodSync(STATE_PATH, 0o600)
}

function psql(dbUrl, sql, vars = {}) {
  const args = [dbUrl, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-At']
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`)
  return execFileSync('psql', args, { input: sql, encoding: 'utf8' }).trim()
}

async function ensureSol(conn, treasury) {
  const balance = await conn.getBalance(treasury.publicKey)
  if (balance >= 0.1 * LAMPORTS_PER_SOL) return
  try {
    const sig = await conn.requestAirdrop(treasury.publicKey, 1 * LAMPORTS_PER_SOL)
    await conn.confirmTransaction(sig, 'confirmed')
    console.log('  treasury: 1 SOL airdropped')
    return
  } catch {
    console.warn('  airdrop unavailable — trying your local Solana keypair')
  }
  const path = process.env.SOLANA_KEYPAIR ?? join(homedir(), '.config', 'solana', 'id.json')
  const hint = `send devnet SOL to ${treasury.publicKey.toBase58()} (https://faucet.solana.com), then rerun`
  if (!existsSync(path)) throw new Error(hint)
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))))
  const available = (await conn.getBalance(payer.publicKey)) - 0.02 * LAMPORTS_PER_SOL
  const lamports = Math.min(0.5 * LAMPORTS_PER_SOL, Math.floor(available))
  if (lamports < 0.05 * LAMPORTS_PER_SOL) throw new Error(hint)
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: treasury.publicKey, lamports }),
  )
  const sig = await conn.sendTransaction(tx, [payer])
  await conn.confirmTransaction(sig, 'confirmed')
  console.log(`  treasury: ${(lamports / LAMPORTS_PER_SOL).toFixed(3)} SOL from your local keypair`)
}

async function setup() {
  const dbUrl = arg(
    '--db-url',
    process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  )
  const functionsUrl = arg('--functions-url', 'http://host.docker.internal:54321/functions/v1')
  const adminEmail = arg('--admin')
  const conn = new Connection(RPC, 'confirmed')

  const state = loadState()
  if (!state.treasurySecret) state.treasurySecret = Array.from(Keypair.generate().secretKey)
  if (!state.depositMasterSecret) state.depositMasterSecret = randomBytes(48).toString('hex')
  saveState(state)
  const treasury = Keypair.fromSecretKey(Uint8Array.from(state.treasurySecret))
  console.log(`RPC: ${RPC}\nTreasury: ${treasury.publicKey.toBase58()}`)

  await ensureSol(conn, treasury)

  if (!state.mint) {
    const mint = await createMint(conn, treasury, treasury.publicKey, null, DECIMALS)
    state.mint = mint.toBase58()
    saveState(state)
    console.log(`  TUSDC mint created: ${state.mint}`)
  }
  const mint = new PublicKey(state.mint)
  const ata = await getOrCreateAssociatedTokenAccount(conn, treasury, mint, treasury.publicKey)
  if (BigInt(ata.amount) < FLOAT / 2n) {
    await mintTo(conn, treasury, mint, ata.address, treasury, FLOAT)
    console.log('  treasury: 1 000 000 TUSDC minted')
  }

  const env = readEnvFile(FUNCTIONS_ENV)
  const cronSecret = env.CRON_SECRET || randomBytes(32).toString('hex')

  psql(
    dbUrl,
    `update public.assets set mint = :'mint', cluster = 'devnet' where code = 'TUSDC';
     update public.app_config set value = to_jsonb(:'treasury'::text), updated_at = now()
       where key = 'treasury_address';
     select vault.update_secret(id, :'furl') from vault.secrets where name = 'prediq_functions_url';
     select vault.create_secret(:'furl', 'prediq_functions_url')
       where not exists (select 1 from vault.secrets where name = 'prediq_functions_url');
     select vault.update_secret(id, :'csecret') from vault.secrets where name = 'prediq_cron_secret';
     select vault.create_secret(:'csecret', 'prediq_cron_secret')
       where not exists (select 1 from vault.secrets where name = 'prediq_cron_secret');`,
    {
      mint: state.mint,
      treasury: treasury.publicKey.toBase58(),
      furl: functionsUrl,
      csecret: cronSecret,
    },
  )
  console.log('  DB: asset mint, treasury address and Vault secrets stored')

  if (adminEmail) {
    const out = psql(
      dbUrl,
      `insert into public.admin_users (user_id, note)
       select id, 'setup-testnet' from auth.users where lower(email) = lower(:'email')
       on conflict do nothing returning user_id;`,
      { email: adminEmail },
    )
    console.log(
      out
        ? `  admin: ${adminEmail} is admin`
        : `  admin: no account for ${adminEmail} yet — sign in once, then rerun`,
    )
  }

  const wanted = {
    TREASURY_SECRET: JSON.stringify(state.treasurySecret),
    DEPOSIT_MASTER_SECRET: state.depositMasterSecret,
    CRON_SECRET: cronSecret,
    SOLANA_RPC_URL: RPC,
    SIWS_CHAIN: 'solana:devnet',
  }
  const missing = Object.keys(wanted).filter((k) => !env[k])
  if (process.argv.includes('--write-env')) {
    if (missing.length) {
      appendFileSync(
        FUNCTIONS_ENV,
        `\n# --- Phase 7 hybrid wallet (setup-testnet) ---\n${missing.map((k) => `${k}=${wanted[k]}`).join('\n')}\n`,
      )
      chmodSync(FUNCTIONS_ENV, 0o600)
    }
    console.log(
      missing.length
        ? `  supabase/functions/.env: added ${missing.join(', ')}`
        : '  supabase/functions/.env: complete',
    )
  } else if (missing.length) {
    console.log(
      `\nMissing in supabase/functions/.env: ${missing.join(', ')} — rerun with --write-env.`,
    )
  }
  console.log('\nDone. Restart `pnpm functions:serve` so the functions pick up the env.')
}

async function fund() {
  const target = process.argv[3]
  const amount = BigInt(Math.round(Number(process.argv[4] ?? '100') * 10 ** DECIMALS))
  const state = loadState()
  if (!state.mint || !state.treasurySecret) throw new Error('run setup first')
  const conn = new Connection(RPC, 'confirmed')
  const treasury = Keypair.fromSecretKey(Uint8Array.from(state.treasurySecret))
  const mint = new PublicKey(state.mint)
  const owner = new PublicKey(target)
  const ata = await getOrCreateAssociatedTokenAccount(conn, treasury, mint, owner, true)
  await mintTo(conn, treasury, mint, ata.address, treasury, amount)
  console.log(`minted ${Number(amount) / 10 ** DECIMALS} TUSDC → ${owner.toBase58()}`)
}

const cmd = process.argv[2]
const run = cmd === 'fund' ? fund : cmd === 'setup' || !cmd ? setup : null
if (!run) {
  console.error('usage: setup-testnet.mjs setup|fund ...')
  process.exit(1)
}
run().catch((e) => {
  console.error(`error: ${e.message}`)
  process.exit(1)
})
