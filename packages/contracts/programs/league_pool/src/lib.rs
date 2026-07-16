//! Prediq `league_pool` — on-chain prize-pool escrow for prediction leagues.
//!
//! DEVNET ONLY, UNAUDITED. This program custodies user funds (USDC SPL tokens).
//! No mainnet deploy without an external security audit + legal review.
//!
//! Design (see DECISIONS.md / packages/contracts/README.md):
//!   * The program computes payouts ITSELF from on-chain `payout_splits` (basis
//!     points, sum == 10000) × `total_pool` with checked math. `settle_league`
//!     receives ONLY the winner ranking — never amounts — so a compromised
//!     settlement authority cannot pay out arbitrary sums.
//!   * Claim pattern, not push: settle writes `claimable_amount` into each
//!     winner's Member PDA; winners claim themselves (pay their own ATA rent).
//!     Refunds work the same way after a cancel.
//!   * Explicit state machine `Open | Locked | Settled | Cancelled` guarded in
//!     every instruction. A league is never both settled and cancelled.
//!
//! Trust model: the `settlement_authority` is a centralized backend key (MVP).
//! It can decide WHO wins but never HOW MUCH — the split math is on-chain.
//! Decentralized/oracle settlement is post-MVP.

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("AuyW4yHoXnjGPgfzF9pUSfFHeqoCDnxmN1cFbZNxtvAj");

/// Basis points denominator: payout splits must sum to exactly 10000.
pub const TOTAL_BPS: u16 = 10_000;
/// Upper bound on payout tiers (matches the Zod schema in @prediq/shared).
pub const MAX_SPLITS: usize = 10;

#[program]
pub mod league_pool {
    use super::*;

    /// Create a league escrow. The creator pays the rent for the League PDA and
    /// the vault token account. `settlement_authority` MUST co-sign — this is
    /// what ties an on-chain league to the platform: a league created with a
    /// forged authority is simply one the platform never recognizes or settles.
    pub fn create_league(ctx: Context<CreateLeague>, args: CreateLeagueArgs) -> Result<()> {
        require!(args.buy_in > 0, PoolError::InvalidBuyIn);
        require!(args.max_members >= 2, PoolError::InvalidMaxMembers);
        require!(
            !args.payout_splits.is_empty() && args.payout_splits.len() <= MAX_SPLITS,
            PoolError::InvalidSplits
        );
        require!(
            (args.payout_splits.len() as u32) <= args.max_members,
            PoolError::InvalidSplits
        );

        // Every tier must be positive and the sum must be exactly 10000 bps.
        let mut sum: u32 = 0;
        for bps in args.payout_splits.iter() {
            require!(*bps > 0, PoolError::InvalidSplits);
            sum = sum
                .checked_add(*bps as u32)
                .ok_or(PoolError::MathOverflow)?;
        }
        require!(sum == TOTAL_BPS as u32, PoolError::SplitsSumMismatch);

        let now = Clock::get()?.unix_timestamp;
        require!(args.join_deadline > now, PoolError::DeadlineInPast);

        let league = &mut ctx.accounts.league;
        league.authority = ctx.accounts.settlement_authority.key();
        league.creator = ctx.accounts.creator.key();
        league.mint = ctx.accounts.mint.key();
        league.vault = ctx.accounts.vault.key();
        league.buy_in = args.buy_in;
        league.total_pool = 0;
        league.member_count = 0;
        league.max_members = args.max_members;
        league.join_deadline = args.join_deadline;
        league.state = LeagueState::Open;
        league.payout_splits = args.payout_splits;
        league.winners_count = 0;
        league.league_id = args.league_id;
        league.bump = ctx.bumps.league;
        league.vault_bump = ctx.bumps.vault;

        emit!(LeagueCreated {
            league: league.key(),
            authority: league.authority,
            mint: league.mint,
            buy_in: league.buy_in,
            join_deadline: league.join_deadline,
        });
        Ok(())
    }

    /// Join a league: transfer the exact buy-in from the user's USDC ATA into the
    /// vault and create the caller's Member PDA. The PDA's seeds include the user
    /// key, so a second join by the same user fails at account init (no double
    /// join). The mint constraints tie both token accounts to `league.mint`.
    pub fn join_league(ctx: Context<JoinLeague>) -> Result<()> {
        let league = &mut ctx.accounts.league;
        require!(league.state == LeagueState::Open, PoolError::NotOpen);

        let now = Clock::get()?.unix_timestamp;
        require!(now < league.join_deadline, PoolError::JoinClosed);
        require!(
            league.member_count < league.max_members,
            PoolError::LeagueFull
        );

        let buy_in = league.buy_in;

        // USDC transfer user -> vault. `token::transfer` + the mint constraints on
        // both accounts guarantee the correct token; amount is the on-chain buy-in.
        token::transfer(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.user_token.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                    authority: ctx.accounts.user.to_account_info(),
                },
            ),
            buy_in,
        )?;

        league.total_pool = league
            .total_pool
            .checked_add(buy_in)
            .ok_or(PoolError::MathOverflow)?;
        league.member_count = league
            .member_count
            .checked_add(1)
            .ok_or(PoolError::MathOverflow)?;

        let member = &mut ctx.accounts.member;
        member.league = league.key();
        member.owner = ctx.accounts.user.key();
        member.buy_in_paid = buy_in;
        member.claimable_amount = 0;
        member.claimed = false;
        member.bump = ctx.bumps.member;

        emit!(MemberJoined {
            league: league.key(),
            member: member.key(),
            owner: member.owner,
            amount: buy_in,
            total_pool: league.total_pool,
        });
        Ok(())
    }

    /// Authority-only: freeze joins ahead of settlement. Open -> Locked.
    pub fn lock_league(ctx: Context<AuthorityOnly>) -> Result<()> {
        let league = &mut ctx.accounts.league;
        require!(league.state == LeagueState::Open, PoolError::NotOpen);
        league.state = LeagueState::Locked;
        emit!(LeagueLocked {
            league: league.key()
        });
        Ok(())
    }

    /// Authority-only: settle a locked league. `winners` is the final ranking
    /// (winner pubkeys, best first). The Member PDAs for exactly those winners,
    /// in the SAME order, are passed as `remaining_accounts`. The program derives
    /// each payout from `payout_splits` × `total_pool`; the rounding remainder
    /// goes deterministically to rank 1. Locked -> Settled.
    // `'info` on both the remaining-accounts slice and the AccountInfos so the
    // Member PDAs loaded from `ctx.remaining_accounts` can become `Account<'info>`.
    pub fn settle_league<'info>(
        ctx: Context<'_, '_, 'info, 'info, SettleLeague<'info>>,
        winners: Vec<Pubkey>,
    ) -> Result<()> {
        let league = &mut ctx.accounts.league;
        require!(league.state == LeagueState::Locked, PoolError::NotLocked);

        // The winner list must match the payout tiers exactly — no more, no less.
        require!(
            winners.len() == league.payout_splits.len(),
            PoolError::WinnerCountMismatch
        );
        require!(
            winners.len() == ctx.remaining_accounts.len(),
            PoolError::WinnerCountMismatch
        );

        // Reject duplicate winners (a repeated pubkey would otherwise get its
        // Member PDA written twice and skew the payout).
        for i in 0..winners.len() {
            for j in (i + 1)..winners.len() {
                require!(winners[i] != winners[j], PoolError::DuplicateWinner);
            }
        }

        // Compute payouts with checked math; sum must equal total_pool exactly.
        let total_pool = league.total_pool as u128;
        let mut amounts: Vec<u64> = Vec::with_capacity(winners.len());
        let mut distributed: u128 = 0;
        for bps in league.payout_splits.iter() {
            let share = total_pool
                .checked_mul(*bps as u128)
                .ok_or(PoolError::MathOverflow)?
                .checked_div(TOTAL_BPS as u128)
                .ok_or(PoolError::MathOverflow)?;
            distributed = distributed
                .checked_add(share)
                .ok_or(PoolError::MathOverflow)?;
            amounts.push(u64::try_from(share).map_err(|_| PoolError::MathOverflow)?);
        }
        // Deterministic remainder handling: the rounding dust goes to rank 1.
        let remainder = total_pool
            .checked_sub(distributed)
            .ok_or(PoolError::MathOverflow)?;
        if !amounts.is_empty() {
            amounts[0] = amounts[0]
                .checked_add(u64::try_from(remainder).map_err(|_| PoolError::MathOverflow)?)
                .ok_or(PoolError::MathOverflow)?;
        }

        let league_key = league.key();
        // Write claimable into each winner's Member PDA. Each remaining account
        // must be the canonical Member PDA for [league, winner] — this both
        // proves the winner is a real member and blocks writing to a fake PDA.
        for (i, winner) in winners.iter().enumerate() {
            let acc = &ctx.remaining_accounts[i];
            let (expected, _bump) =
                Pubkey::find_program_address(&member_seeds(&league_key, winner), &crate::ID);
            require_keys_eq!(acc.key(), expected, PoolError::InvalidWinnerAccount);

            let mut member: Account<Member> = Account::try_from(acc)?;
            require_keys_eq!(member.league, league_key, PoolError::InvalidWinnerAccount);
            require_keys_eq!(member.owner, *winner, PoolError::InvalidWinnerAccount);

            member.claimable_amount = amounts[i];
            member.exit(&crate::ID)?;

            emit!(WinnerSet {
                league: league_key,
                owner: *winner,
                rank: (i as u16) + 1,
                amount: amounts[i],
            });
        }

        league.winners_count = winners.len() as u8;
        league.state = LeagueState::Settled;

        emit!(LeagueSettled {
            league: league_key,
            total_pool: league.total_pool,
            winners: league.winners_count,
        });
        Ok(())
    }

    /// Authority-only: cancel a league that never resolved. Open|Locked ->
    /// Cancelled. Members reclaim their exact buy-in via `claim_refund`.
    pub fn cancel_league(ctx: Context<AuthorityOnly>) -> Result<()> {
        let league = &mut ctx.accounts.league;
        require!(
            league.state == LeagueState::Open || league.state == LeagueState::Locked,
            PoolError::NotCancellable
        );
        league.state = LeagueState::Cancelled;
        emit!(LeagueCancelled {
            league: league.key()
        });
        Ok(())
    }

    /// A winner claims their prize. Only in Settled state, only the member owner,
    /// only if there is something to claim and it hasn't been claimed yet. The
    /// winner's ATA is created on demand (they pay its rent).
    pub fn claim_winnings(ctx: Context<Claim>) -> Result<()> {
        require!(
            ctx.accounts.league.state == LeagueState::Settled,
            PoolError::NotSettled
        );
        require!(!ctx.accounts.member.claimed, PoolError::AlreadyClaimed);
        require!(
            ctx.accounts.member.claimable_amount > 0,
            PoolError::NothingToClaim
        );

        let amount = ctx.accounts.member.claimable_amount;
        let owner = ctx.accounts.member.owner;
        // Mark claimed BEFORE the transfer (state-first) so a re-entrant call in
        // the same slot can't double-spend. The mutable borrow ends on this line,
        // so the immutable borrows for the CPI below don't conflict (E0502).
        ctx.accounts.member.claimed = true;

        transfer_from_vault(&ctx.accounts.vault_ctx(), &ctx.accounts.league, amount)?;

        emit!(WinningsClaimed {
            league: ctx.accounts.league.key(),
            owner,
            amount,
        });
        Ok(())
    }

    /// A member reclaims their buy-in after a cancel. Only in Cancelled state,
    /// only the member owner, exactly once, exactly the buy-in they paid.
    pub fn claim_refund(ctx: Context<Claim>) -> Result<()> {
        require!(
            ctx.accounts.league.state == LeagueState::Cancelled,
            PoolError::NotCancelled
        );
        require!(!ctx.accounts.member.claimed, PoolError::AlreadyClaimed);

        let amount = ctx.accounts.member.buy_in_paid;
        require!(amount > 0, PoolError::NothingToClaim);
        let owner = ctx.accounts.member.owner;
        // Mutable borrow ends here so the CPI's immutable borrows don't conflict.
        ctx.accounts.member.claimed = true;

        transfer_from_vault(&ctx.accounts.vault_ctx(), &ctx.accounts.league, amount)?;

        emit!(RefundClaimed {
            league: ctx.accounts.league.key(),
            owner,
            amount,
        });
        Ok(())
    }
}

// ------------------------------------------------------------------- helpers

/// Canonical Member PDA seeds for a (league, owner) pair.
fn member_seeds<'a>(league: &'a Pubkey, owner: &'a Pubkey) -> [&'a [u8]; 3] {
    [b"member", league.as_ref(), owner.as_ref()]
}

/// Signed vault -> destination transfer using the vault PDA's authority (the
/// League PDA). Shared by both claim paths so the seeds live in one place.
fn transfer_from_vault(v: &VaultTransfer, league: &Account<League>, amount: u64) -> Result<()> {
    let league_id = league.league_id;
    let bump = &[league.bump];
    let signer_seeds: &[&[&[u8]]] = &[&[b"league", league_id.as_ref(), bump]];
    token::transfer(
        CpiContext::new_with_signer(
            v.token_program.clone(),
            Transfer {
                from: v.vault.clone(),
                to: v.destination.clone(),
                authority: v.league.clone(),
            },
            signer_seeds,
        ),
        amount,
    )
}

/// The four account infos a signed vault transfer needs, decoupled from the
/// concrete Accounts struct so `transfer_from_vault` stays reusable.
struct VaultTransfer<'info> {
    token_program: AccountInfo<'info>,
    vault: AccountInfo<'info>,
    destination: AccountInfo<'info>,
    league: AccountInfo<'info>,
}

// -------------------------------------------------------------------- state

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum LeagueState {
    Open,
    Locked,
    Settled,
    Cancelled,
}

#[account]
pub struct League {
    /// Backend settlement authority — decides winners, never amounts.
    pub authority: Pubkey,
    /// Who created + paid rent for this escrow.
    pub creator: Pubkey,
    /// USDC mint this pool is denominated in.
    pub mint: Pubkey,
    /// Vault token account (PDA-owned) holding the pool.
    pub vault: Pubkey,
    /// Buy-in per member, in USDC base units (6 decimals).
    pub buy_in: u64,
    /// Sum of all buy-ins currently escrowed.
    pub total_pool: u64,
    pub member_count: u32,
    pub max_members: u32,
    /// Unix timestamp; joins are refused at/after this.
    pub join_deadline: i64,
    pub state: LeagueState,
    /// Payout tiers in basis points, sum == 10000.
    pub payout_splits: Vec<u16>,
    /// Number of winners paid at settlement (0 until Settled).
    pub winners_count: u8,
    /// DB league UUID (16 bytes) — PDA seed tying chain <-> Postgres row.
    pub league_id: [u8; 16],
    pub bump: u8,
    pub vault_bump: u8,
}

impl League {
    // discriminator(8) + authority(32) + creator(32) + mint(32) + vault(32)
    // + buy_in(8) + total_pool(8) + member_count(4) + max_members(4)
    // + join_deadline(8) + state(1) + splits(4 + 2*MAX_SPLITS) + winners_count(1)
    // + league_id(16) + bump(1) + vault_bump(1)
    pub const SPACE: usize =
        8 + 32 + 32 + 32 + 32 + 8 + 8 + 4 + 4 + 8 + 1 + (4 + 2 * MAX_SPLITS) + 1 + 16 + 1 + 1;
}

#[account]
pub struct Member {
    pub league: Pubkey,
    pub owner: Pubkey,
    /// Exact buy-in this member paid (refunded verbatim on cancel).
    pub buy_in_paid: u64,
    /// Prize written at settlement; 0 for non-winners.
    pub claimable_amount: u64,
    /// True once winnings or refund have been withdrawn — blocks double claims.
    pub claimed: bool,
    pub bump: u8,
}

impl Member {
    pub const SPACE: usize = 8 + 32 + 32 + 8 + 8 + 1 + 1;
}

// ------------------------------------------------------------------- args

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateLeagueArgs {
    /// DB league UUID bytes — the League PDA seed.
    pub league_id: [u8; 16],
    pub buy_in: u64,
    pub payout_splits: Vec<u16>,
    pub join_deadline: i64,
    pub max_members: u32,
}

// --------------------------------------------------------------- accounts

#[derive(Accounts)]
#[instruction(args: CreateLeagueArgs)]
pub struct CreateLeague<'info> {
    #[account(
        init,
        payer = creator,
        space = League::SPACE,
        seeds = [b"league", args.league_id.as_ref()],
        bump
    )]
    pub league: Account<'info, League>,

    /// Vault token account owned by the League PDA. Rent paid by the creator.
    #[account(
        init,
        payer = creator,
        seeds = [b"vault", league.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = league,
    )]
    pub vault: Account<'info, TokenAccount>,

    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub creator: Signer<'info>,

    /// Backend settlement authority MUST co-sign creation (see create_league).
    pub settlement_authority: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct JoinLeague<'info> {
    #[account(
        mut,
        seeds = [b"league", league.league_id.as_ref()],
        bump = league.bump,
    )]
    pub league: Account<'info, League>,

    #[account(
        mut,
        seeds = [b"vault", league.key().as_ref()],
        bump = league.vault_bump,
        constraint = vault.key() == league.vault @ PoolError::InvalidVault,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        init,
        payer = user,
        space = Member::SPACE,
        seeds = [b"member", league.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub member: Account<'info, Member>,

    /// Caller's USDC token account — must match the league mint (blocks a wrong
    /// or spoofed mint) and be owned by the caller.
    #[account(
        mut,
        constraint = user_token.mint == league.mint @ PoolError::WrongMint,
        constraint = user_token.owner == user.key() @ PoolError::InvalidTokenOwner,
    )]
    pub user_token: Account<'info, TokenAccount>,

    #[account(mut)]
    pub user: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AuthorityOnly<'info> {
    #[account(
        mut,
        seeds = [b"league", league.league_id.as_ref()],
        bump = league.bump,
        has_one = authority @ PoolError::Unauthorized,
    )]
    pub league: Account<'info, League>,

    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct SettleLeague<'info> {
    #[account(
        mut,
        seeds = [b"league", league.league_id.as_ref()],
        bump = league.bump,
        has_one = authority @ PoolError::Unauthorized,
    )]
    pub league: Account<'info, League>,

    pub authority: Signer<'info>,
    // Winner Member PDAs are passed as remaining_accounts, in ranking order.
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(
        seeds = [b"league", league.league_id.as_ref()],
        bump = league.bump,
    )]
    pub league: Account<'info, League>,

    #[account(
        mut,
        seeds = [b"vault", league.key().as_ref()],
        bump = league.vault_bump,
        constraint = vault.key() == league.vault @ PoolError::InvalidVault,
    )]
    pub vault: Account<'info, TokenAccount>,

    #[account(
        mut,
        seeds = [b"member", league.key().as_ref(), owner.key().as_ref()],
        bump = member.bump,
        has_one = owner @ PoolError::Unauthorized,
        constraint = member.league == league.key() @ PoolError::InvalidWinnerAccount,
    )]
    pub member: Account<'info, Member>,

    /// Destination USDC ATA for the claimant, created on demand (owner pays rent).
    #[account(
        init_if_needed,
        payer = owner,
        associated_token::mint = mint,
        associated_token::authority = owner,
    )]
    pub owner_token: Account<'info, TokenAccount>,

    #[account(constraint = mint.key() == league.mint @ PoolError::WrongMint)]
    pub mint: Account<'info, Mint>,

    #[account(mut)]
    pub owner: Signer<'info>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

impl<'info> Claim<'info> {
    fn vault_ctx(&self) -> VaultTransfer<'info> {
        VaultTransfer {
            token_program: self.token_program.to_account_info(),
            vault: self.vault.to_account_info(),
            destination: self.owner_token.to_account_info(),
            league: self.league.to_account_info(),
        }
    }
}

// -------------------------------------------------------------------- events

#[event]
pub struct LeagueCreated {
    pub league: Pubkey,
    pub authority: Pubkey,
    pub mint: Pubkey,
    pub buy_in: u64,
    pub join_deadline: i64,
}

#[event]
pub struct MemberJoined {
    pub league: Pubkey,
    pub member: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
    pub total_pool: u64,
}

#[event]
pub struct LeagueLocked {
    pub league: Pubkey,
}

#[event]
pub struct WinnerSet {
    pub league: Pubkey,
    pub owner: Pubkey,
    pub rank: u16,
    pub amount: u64,
}

#[event]
pub struct LeagueSettled {
    pub league: Pubkey,
    pub total_pool: u64,
    pub winners: u8,
}

#[event]
pub struct LeagueCancelled {
    pub league: Pubkey,
}

#[event]
pub struct WinningsClaimed {
    pub league: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

#[event]
pub struct RefundClaimed {
    pub league: Pubkey,
    pub owner: Pubkey,
    pub amount: u64,
}

// -------------------------------------------------------------------- errors

#[error_code]
pub enum PoolError {
    #[msg("Buy-in must be greater than zero")]
    InvalidBuyIn,
    #[msg("A league needs at least two member slots")]
    InvalidMaxMembers,
    #[msg("Payout splits must be 1..=10 positive tiers")]
    InvalidSplits,
    #[msg("Payout splits must sum to exactly 10000 basis points")]
    SplitsSumMismatch,
    #[msg("Join deadline must be in the future")]
    DeadlineInPast,
    #[msg("League is not open for joining")]
    NotOpen,
    #[msg("Joining is closed (deadline passed)")]
    JoinClosed,
    #[msg("League is full")]
    LeagueFull,
    #[msg("League is not in the locked state")]
    NotLocked,
    #[msg("League is not settled")]
    NotSettled,
    #[msg("League is not cancelled")]
    NotCancelled,
    #[msg("League cannot be cancelled from its current state")]
    NotCancellable,
    #[msg("Winner count must match the number of payout tiers")]
    WinnerCountMismatch,
    #[msg("Duplicate winner in the ranking")]
    DuplicateWinner,
    #[msg("Winner account is not the canonical member PDA")]
    InvalidWinnerAccount,
    #[msg("Only the settlement authority may do this")]
    Unauthorized,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Wrong token mint")]
    WrongMint,
    #[msg("Token account owner mismatch")]
    InvalidTokenOwner,
    #[msg("Vault account mismatch")]
    InvalidVault,
    #[msg("Checked math overflow")]
    MathOverflow,
}
