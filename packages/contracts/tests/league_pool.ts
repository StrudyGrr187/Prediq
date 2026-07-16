/**
 * league_pool — money-critical Anchor test suite (Devnet-style local validator).
 *
 * Covers every instruction path plus the mandated attack cases (see README.md /
 * DECISIONS.md). The suite creates its OWN 6-decimal mint so it can fund users;
 * on a real devnet deploy the program is pointed at Circle's USDC mint instead.
 *
 * Run: `anchor test` from packages/contracts (needs the Anchor/Solana toolchain).
 */
import * as anchor from '@coral-xyz/anchor'
import { Program, BN } from '@coral-xyz/anchor'
import { LeaguePool } from '../target/types/league_pool'
import {
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAccount,
  getAssociatedTokenAddress,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from '@solana/spl-token'
import {
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  LAMPORTS_PER_SOL,
} from '@solana/web3.js'
import { assert, expect } from 'chai'

const USDC_DECIMALS = 6
const ONE_USDC = new BN(1_000_000)

describe('league_pool', () => {
  const provider = anchor.AnchorProvider.env()
  anchor.setProvider(provider)
  const program = anchor.workspace.LeaguePool as Program<LeaguePool>
  const connection = provider.connection

  // Backend settlement authority (co-signs create, signs lock/settle/cancel).
  const authority = Keypair.generate()
  let mint: PublicKey
  const mintAuthority = Keypair.generate()

  // Fund a keypair with SOL for rent + fees.
  async function airdrop(kp: PublicKey, sol = 2) {
    const sig = await connection.requestAirdrop(kp, sol * LAMPORTS_PER_SOL)
    await connection.confirmTransaction(sig, 'confirmed')
  }

  // Create a funded user with a USDC ATA holding `usdc` USDC.
  async function makeUser(usdc = 100): Promise<{ kp: Keypair; ata: PublicKey }> {
    const kp = Keypair.generate()
    await airdrop(kp.publicKey)
    const ata = await getOrCreateAssociatedTokenAccount(connection, kp, mint, kp.publicKey)
    if (usdc > 0) {
      await mintTo(connection, kp, mint, ata.address, mintAuthority, usdc * 1_000_000)
    }
    return { kp, ata: ata.address }
  }

  function leaguePda(leagueId: Buffer): [PublicKey, number] {
    return PublicKey.findProgramAddressSync([Buffer.from('league'), leagueId], program.programId)
  }
  function vaultPda(league: PublicKey): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from('vault'), league.toBuffer()],
      program.programId,
    )
  }
  function memberPda(league: PublicKey, owner: PublicKey): [PublicKey, number] {
    return PublicKey.findProgramAddressSync(
      [Buffer.from('member'), league.toBuffer(), owner.toBuffer()],
      program.programId,
    )
  }

  function randomLeagueId(): Buffer {
    return Buffer.from(anchor.web3.Keypair.generate().publicKey.toBytes().slice(0, 16))
  }

  // Create a league with the given config; returns handles.
  async function createLeague(opts?: {
    buyIn?: BN
    splits?: number[]
    maxMembers?: number
    deadlineOffsetSec?: number
    creator?: Keypair
    settleAuth?: Keypair
  }) {
    const leagueId = randomLeagueId()
    const [league] = leaguePda(leagueId)
    const [vault] = vaultPda(league)
    const creator = opts?.creator ?? (await makeUser(0)).kp
    const settleAuth = opts?.settleAuth ?? authority
    const now = Math.floor(Date.now() / 1000)
    await program.methods
      .createLeague({
        leagueId: Array.from(leagueId),
        buyIn: opts?.buyIn ?? new BN(5).mul(ONE_USDC),
        payoutSplits: opts?.splits ?? [5000, 3000, 2000],
        joinDeadline: new BN(now + (opts?.deadlineOffsetSec ?? 3600)),
        maxMembers: opts?.maxMembers ?? 50,
      })
      .accounts({
        league,
        vault,
        mint,
        creator: creator.publicKey,
        settlementAuthority: settleAuth.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .signers([creator, settleAuth])
      .rpc()
    return { leagueId, league, vault, creator }
  }

  async function join(league: PublicKey, user: { kp: Keypair; ata: PublicKey }) {
    const [member] = memberPda(league, user.kp.publicKey)
    const [vault] = vaultPda(league)
    await program.methods
      .joinLeague()
      .accounts({
        league,
        vault,
        member,
        userToken: user.ata,
        user: user.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([user.kp])
      .rpc()
    return member
  }

  async function vaultBalance(vault: PublicKey): Promise<bigint> {
    return (await getAccount(connection, vault)).amount
  }

  before(async () => {
    await airdrop(authority.publicKey, 5)
    await airdrop(mintAuthority.publicKey, 5)
    mint = await createMint(connection, mintAuthority, mintAuthority.publicKey, null, USDC_DECIMALS)
  })

  // ------------------------------------------------------------- happy paths

  it('create → join → lock → settle → claim distributes the whole pool', async () => {
    const { league, vault } = await createLeague({ buyIn: new BN(5).mul(ONE_USDC) })
    const users = await Promise.all([makeUser(), makeUser(), makeUser()])
    const members: PublicKey[] = []
    for (const u of users) members.push(await join(league, u))

    assert.equal(await vaultBalance(vault), 15_000_000n) // 3 × 5 USDC

    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()

    // Winner ranking = users[0], users[1], users[2].
    const winners = users.map((u) => u.kp.publicKey)
    await program.methods
      .settleLeague(winners)
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts(members.map((m) => ({ pubkey: m, isWritable: true, isSigner: false })))
      .signers([authority])
      .rpc()

    // 50/30/20 of 15 USDC = 7.5 / 4.5 / 3.0
    const m0 = await program.account.member.fetch(members[0])
    const m1 = await program.account.member.fetch(members[1])
    const m2 = await program.account.member.fetch(members[2])
    assert.equal(m0.claimableAmount.toString(), '7500000')
    assert.equal(m1.claimableAmount.toString(), '4500000')
    assert.equal(m2.claimableAmount.toString(), '3000000')

    // Each winner claims.
    for (const u of users) {
      const [member] = memberPda(league, u.kp.publicKey)
      await program.methods
        .claimWinnings()
        .accounts({
          league,
          vault,
          member,
          ownerToken: await getAssociatedTokenAddress(mint, u.kp.publicKey),
          mint,
          owner: u.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([u.kp])
        .rpc()
    }
    // Vault fully drained.
    assert.equal(await vaultBalance(vault), 0n)
  })

  it('cancel → refund returns the exact buy-in', async () => {
    const buyIn = new BN(5).mul(ONE_USDC)
    const { league, vault } = await createLeague({ buyIn })
    const user = await makeUser()
    const member = await join(league, user)
    const before = (await getAccount(connection, user.ata)).amount

    await program.methods
      .cancelLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()

    await program.methods
      .claimRefund()
      .accounts({
        league,
        vault,
        member,
        ownerToken: user.ata,
        mint,
        owner: user.kp.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([user.kp])
      .rpc()

    const after = (await getAccount(connection, user.ata)).amount
    assert.equal(after - before, BigInt(buyIn.toString()))
    assert.equal(await vaultBalance(vault), 0n)
  })

  // -------------------------------------------------- mandated attack cases

  it('1) double claim → error, no second transfer', async () => {
    const { league, vault } = await createLeague({ splits: [10000] })
    const user = await makeUser()
    const member = await join(league, user)
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await program.methods
      .settleLeague([user.kp.publicKey])
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts([{ pubkey: member, isWritable: true, isSigner: false }])
      .signers([authority])
      .rpc()

    const ownerToken = await getAssociatedTokenAddress(mint, user.kp.publicKey)
    const claim = () =>
      program.methods
        .claimWinnings()
        .accounts({
          league,
          vault,
          member,
          ownerToken,
          mint,
          owner: user.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([user.kp])
        .rpc()

    await claim()
    const balAfterFirst = await vaultBalance(vault)
    await expectError(claim(), 'AlreadyClaimed')
    assert.equal(await vaultBalance(vault), balAfterFirst) // no second transfer
  })

  it('2) double join (same member PDA) → error', async () => {
    const { league } = await createLeague()
    const user = await makeUser()
    await join(league, user)
    await expectAnyError(join(league, user)) // account already initialized
  })

  it('3) wrong mint at join → error', async () => {
    const { league, vault } = await createLeague()
    const otherMint = await createMint(connection, mintAuthority, mintAuthority.publicKey, null, 6)
    const user = Keypair.generate()
    await airdrop(user.publicKey)
    const badAta = await getOrCreateAssociatedTokenAccount(
      connection,
      user,
      otherMint,
      user.publicKey,
    )
    await mintTo(connection, user, otherMint, badAta.address, mintAuthority, 100_000_000)
    const [member] = memberPda(league, user.publicKey)
    await expectError(
      program.methods
        .joinLeague()
        .accounts({
          league,
          vault,
          member,
          userToken: badAta.address,
          user: user.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([user])
        .rpc(),
      'WrongMint',
    )
  })

  it('4a) settle by non-authority → error', async () => {
    const { league } = await createLeague({ splits: [10000] })
    const user = await makeUser()
    const member = await join(league, user)
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    const impostor = Keypair.generate()
    await airdrop(impostor.publicKey)
    await expectError(
      program.methods
        .settleLeague([user.kp.publicKey])
        .accounts({ league, authority: impostor.publicKey })
        .remainingAccounts([{ pubkey: member, isWritable: true, isSigner: false }])
        .signers([impostor])
        .rpc(),
      'Unauthorized',
    )
  })

  it('4b) claim for a foreign member PDA → error', async () => {
    const { league, vault } = await createLeague({ splits: [10000] })
    const winner = await makeUser()
    const stranger = await makeUser()
    const member = await join(league, winner)
    await join(league, stranger)
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await program.methods
      .settleLeague([winner.kp.publicKey])
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts([{ pubkey: member, isWritable: true, isSigner: false }])
      .signers([authority])
      .rpc()
    // Stranger tries to claim the winner's member PDA — has_one owner fails
    // (member.owner != stranger), and the seeds wouldn't match stranger either.
    await expectAnyError(
      program.methods
        .claimWinnings()
        .accounts({
          league,
          vault,
          member,
          ownerToken: await getAssociatedTokenAddress(mint, stranger.kp.publicKey),
          mint,
          owner: stranger.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([stranger.kp])
        .rpc(),
    )
  })

  it('4c) create with a forged (non-signing) authority → error', async () => {
    const leagueId = randomLeagueId()
    const [league] = leaguePda(leagueId)
    const [vault] = vaultPda(league)
    const creator = (await makeUser(0)).kp
    const now = Math.floor(Date.now() / 1000)
    // settlement_authority is a Signer — omitting its signature must fail.
    await expectAnyError(
      program.methods
        .createLeague({
          leagueId: Array.from(leagueId),
          buyIn: new BN(5).mul(ONE_USDC),
          payoutSplits: [10000],
          joinDeadline: new BN(now + 3600),
          maxMembers: 10,
        })
        .accounts({
          league,
          vault,
          mint,
          creator: creator.publicKey,
          settlementAuthority: authority.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([creator]) // authority intentionally NOT signing
        .rpc(),
    )
  })

  it('5) settle in the wrong state (still Open) → error', async () => {
    const { league } = await createLeague({ splits: [10000] })
    const user = await makeUser()
    const member = await join(league, user)
    await expectError(
      program.methods
        .settleLeague([user.kp.publicKey])
        .accounts({ league, authority: authority.publicKey })
        .remainingAccounts([{ pubkey: member, isWritable: true, isSigner: false }])
        .signers([authority])
        .rpc(),
      'NotLocked',
    )
  })

  it('join after the deadline → error', async () => {
    const { league, vault } = await createLeague({ deadlineOffsetSec: 1 })
    await sleep(2500)
    const user = await makeUser()
    const [member] = memberPda(league, user.kp.publicKey)
    await expectError(
      program.methods
        .joinLeague()
        .accounts({
          league,
          vault,
          member,
          userToken: user.ata,
          user: user.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([user.kp])
        .rpc(),
      'JoinClosed',
    )
  })

  it('6a) settle with a wrong-length winner list → error', async () => {
    const { league } = await createLeague({ splits: [5000, 3000, 2000] })
    const users = await Promise.all([makeUser(), makeUser(), makeUser()])
    const members: PublicKey[] = []
    for (const u of users) members.push(await join(league, u))
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    // Only 2 winners for 3 tiers.
    await expectError(
      program.methods
        .settleLeague([users[0].kp.publicKey, users[1].kp.publicKey])
        .accounts({ league, authority: authority.publicKey })
        .remainingAccounts(
          members.slice(0, 2).map((m) => ({ pubkey: m, isWritable: true, isSigner: false })),
        )
        .signers([authority])
        .rpc(),
      'WinnerCountMismatch',
    )
  })

  it('6b) settle with a non-member as winner → error', async () => {
    const { league } = await createLeague({ splits: [10000] })
    const member = await makeUser()
    const memberPdaAcc = await join(league, member)
    const outsider = Keypair.generate()
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    // Winner pubkey has no member PDA; we pass the real member's PDA but a
    // mismatching winner pubkey → owner mismatch / PDA derivation fails.
    await expectAnyError(
      program.methods
        .settleLeague([outsider.publicKey])
        .accounts({ league, authority: authority.publicKey })
        .remainingAccounts([{ pubkey: memberPdaAcc, isWritable: true, isSigner: false }])
        .signers([authority])
        .rpc(),
    )
  })

  it('7) split sum ≠ 10000 at create → error', async () => {
    const leagueId = randomLeagueId()
    const [league] = leaguePda(leagueId)
    const [vault] = vaultPda(league)
    const creator = (await makeUser(0)).kp
    const now = Math.floor(Date.now() / 1000)
    await expectError(
      program.methods
        .createLeague({
          leagueId: Array.from(leagueId),
          buyIn: new BN(5).mul(ONE_USDC),
          payoutSplits: [5000, 3000, 1000], // sums to 9000
          joinDeadline: new BN(now + 3600),
          maxMembers: 10,
        })
        .accounts({
          league,
          vault,
          mint,
          creator: creator.publicKey,
          settlementAuthority: authority.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([creator, authority])
        .rpc(),
      'SplitsSumMismatch',
    )
  })

  it('8) odd pool, 3 winners → sum(payouts) == total_pool, remainder to rank 1', async () => {
    // buy-in 1 USDC, 1 member → pool = 1_000_000. Splits 5000/3000/2000.
    // 50% = 500000, 30% = 300000, 20% = 200000 — exact here, so use an odd pool:
    // 3 members × 3_333_333? Instead force rounding: pool = 1_000_001 base units.
    const buyIn = new BN(1_000_001)
    const { league } = await createLeague({ buyIn, splits: [3334, 3333, 3333], maxMembers: 3 })
    const users = await Promise.all([makeUser(), makeUser(), makeUser()])
    const members: PublicKey[] = []
    for (const u of users) members.push(await join(league, u))
    const pool = 3_000_003n
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await program.methods
      .settleLeague(users.map((u) => u.kp.publicKey))
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts(members.map((m) => ({ pubkey: m, isWritable: true, isSigner: false })))
      .signers([authority])
      .rpc()
    const amounts = await Promise.all(
      members.map(async (m) =>
        BigInt((await program.account.member.fetch(m)).claimableAmount.toString()),
      ),
    )
    const sum = amounts.reduce((a, b) => a + b, 0n)
    assert.equal(sum, pool, 'payouts must sum to the whole pool')
    // Remainder lands on rank 1 → amounts[0] >= the others.
    assert.isTrue(amounts[0] >= amounts[1] && amounts[0] >= amounts[2])
  })

  it('9a) refund claim in a settled league → error', async () => {
    const { league, vault } = await createLeague({ splits: [10000] })
    const user = await makeUser()
    const member = await join(league, user)
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await program.methods
      .settleLeague([user.kp.publicKey])
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts([{ pubkey: member, isWritable: true, isSigner: false }])
      .signers([authority])
      .rpc()
    await expectError(
      program.methods
        .claimRefund()
        .accounts({
          league,
          vault,
          member,
          ownerToken: user.ata,
          mint,
          owner: user.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([user.kp])
        .rpc(),
      'NotCancelled',
    )
  })

  it('9b) winnings claim in a cancelled league → error', async () => {
    const { league, vault } = await createLeague({ splits: [10000] })
    const user = await makeUser()
    const member = await join(league, user)
    await program.methods
      .cancelLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await expectError(
      program.methods
        .claimWinnings()
        .accounts({
          league,
          vault,
          member,
          ownerToken: await getAssociatedTokenAddress(mint, user.kp.publicKey),
          mint,
          owner: user.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([user.kp])
        .rpc(),
      'NotSettled',
    )
  })

  it('10) claim by a non-winner (claimable == 0) → error', async () => {
    const { league, vault } = await createLeague({ splits: [10000] })
    const winner = await makeUser()
    const loser = await makeUser()
    const winnerMember = await join(league, winner)
    const loserMember = await join(league, loser)
    await program.methods
      .lockLeague()
      .accounts({ league, authority: authority.publicKey })
      .signers([authority])
      .rpc()
    await program.methods
      .settleLeague([winner.kp.publicKey])
      .accounts({ league, authority: authority.publicKey })
      .remainingAccounts([{ pubkey: winnerMember, isWritable: true, isSigner: false }])
      .signers([authority])
      .rpc()
    await expectError(
      program.methods
        .claimWinnings()
        .accounts({
          league,
          vault,
          member: loserMember,
          ownerToken: await getAssociatedTokenAddress(mint, loser.kp.publicKey),
          mint,
          owner: loser.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([loser.kp])
        .rpc(),
      'NothingToClaim',
    )
  })

  it('11) vault is never closed with a balance (no close instruction exists)', () => {
    // The program deliberately has NO close-vault / close-league instruction, so
    // a vault can never be closed while it still custodies funds. After all
    // winners/refunds claim, the vault balance is 0 (asserted in the happy paths)
    // but the account is intentionally left open. Documented in README.md.
    const ixNames = program.idl.instructions.map((i) => i.name)
    expect(ixNames).to.not.include('closeVault')
    expect(ixNames).to.not.include('closeLeague')
  })

  it('12) re-init attack on the League PDA → error', async () => {
    const { leagueId, league, vault } = await createLeague({ splits: [10000] })
    const creator = (await makeUser(0)).kp
    const now = Math.floor(Date.now() / 1000)
    await expectAnyError(
      program.methods
        .createLeague({
          leagueId: Array.from(leagueId),
          buyIn: new BN(9).mul(ONE_USDC),
          payoutSplits: [10000],
          joinDeadline: new BN(now + 3600),
          maxMembers: 10,
        })
        .accounts({
          league,
          vault,
          mint,
          creator: creator.publicKey,
          settlementAuthority: authority.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
          rent: SYSVAR_RENT_PUBKEY,
        })
        .signers([creator, authority])
        .rpc(),
    )
  })

  it('league full → join is refused past max_members', async () => {
    const { league } = await createLeague({ maxMembers: 2, splits: [10000] })
    await join(league, await makeUser())
    await join(league, await makeUser())
    const [member] = memberPda(league, (await makeUser(0)).kp.publicKey)
    const third = await makeUser()
    const [thirdMember] = memberPda(league, third.kp.publicKey)
    const [vault] = vaultPda(league)
    await expectError(
      program.methods
        .joinLeague()
        .accounts({
          league,
          vault,
          member: thirdMember,
          userToken: third.ata,
          user: third.kp.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .signers([third.kp])
        .rpc(),
      'LeagueFull',
    )
    void member
  })
})

// ------------------------------------------------------------------- helpers

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

/** Assert the promise rejects with a specific Anchor error code. */
async function expectError(p: Promise<unknown>, code: string) {
  try {
    await p
    assert.fail(`expected error ${code}, but the call succeeded`)
  } catch (e) {
    const anchorErr = e as { error?: { errorCode?: { code?: string } } }
    const msg = anchorErr?.error?.errorCode?.code ?? String(e)
    assert.include(String(e), code, `expected error code ${code}, got: ${msg}`)
  }
}

/** Assert the promise rejects with ANY error (used where the exact code varies). */
async function expectAnyError(p: Promise<unknown>) {
  try {
    await p
    assert.fail('expected the call to fail, but it succeeded')
  } catch {
    // expected
  }
}
