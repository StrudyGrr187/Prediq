# @prediq/contracts — `league_pool` Anchor program

On-chain USDC prize-pool escrow for Prediq prediction leagues. **Devnet only,
unaudited.** This program custodies user funds — no mainnet deploy without an
external security audit AND a legal/regulatory review (gambling law, AT/EU).

- Program id: `GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq` — deployed to Devnet and
  kept in sync across the committed
  `target/deploy/league_pool-keypair.json` (kept in sync across `declare_id!`,
  `Anchor.toml` and `.env.example` via `anchor keys sync`). The REAL devnet
  program id is fixed at the first `anchor deploy`; re-run `anchor keys sync` and
  update `.env` if a fresh keypair is generated.
- Source: `programs/league_pool/src/lib.rs`
- Tests: `tests/league_pool.ts`
- `Cargo.lock` is committed for reproducible builds (pins the rustc-1.75-
  compatible dependency set the Solana 1.18 / Anchor 0.30.1 toolchain resolves).

## Architecture

- **The program computes payouts ITSELF.** `settle_league` receives ONLY the
  winner ranking (pubkeys, best first) from the settlement authority — never
  amounts. Each payout is `floor(total_pool × split_bps / 10000)` (checked math);
  the rounding remainder goes deterministically to rank 1. A compromised
  authority can pick winners but can never pay out an arbitrary sum. Splits must
  sum to exactly 10000 bps, enforced at `create_league`.
- **Claim pattern, not push.** `settle_league` only writes `claimable_amount`
  into each winner's Member PDA. Winners withdraw themselves (`claim_winnings`)
  and pay their own ATA rent (`init_if_needed`). Refunds work the same way after
  a cancel (`cancel_league` → `claim_refund`, exact buy-in back).
- **State machine** `Open | Locked | Settled | Cancelled`, guarded in every
  instruction. A league is never both settled and cancelled. `join_league` only
  in `Open` and before `join_deadline`; winner claims only in `Settled`; refund
  claims only in `Cancelled`.
- **Trust model.** The `settlement_authority` is a centralized backend key (MVP)
  that MUST co-sign `create_league` (this ties an on-chain league to the
  platform) and signs `lock`/`settle`/`cancel`. Decentralized/oracle settlement
  is post-MVP and communicated honestly in the UI.

### Instructions

| Instruction      | Signer(s)           | State transition         |
| ---------------- | ------------------- | ------------------------ |
| `create_league`  | creator + authority | → Open (creates vault)   |
| `join_league`    | user                | Open (USDC → vault)      |
| `lock_league`    | authority           | Open → Locked            |
| `settle_league`  | authority           | Locked → Settled         |
| `cancel_league`  | authority           | Open\|Locked → Cancelled |
| `claim_winnings` | winner              | Settled (vault → winner) |
| `claim_refund`   | member              | Cancelled (vault → user) |

Events are emitted for every money movement (join, settle/winner, claim, refund,
lock, cancel) for frontend indexing.

### PDAs

- League: `["league", league_id (16-byte DB uuid)]`
- Vault (token account, authority = League PDA): `["vault", league]`
- Member: `["member", league, owner]` — the seed blocks double joins at init.

### USDC mint

Circle's devnet USDC `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` is the default
(config + `.env`). Overridable for local tests with an own mint. The test suite
creates its OWN 6-decimal mint (it needs mint authority to fund users) so
`anchor test` runs fully offline.

## Build & test

The Anchor/Solana toolchain is NOT bundled in this repo. Install it once:

```bash
# Rust (already present in CI images): https://rustup.rs
# Solana CLI:
sh -c "$(curl -sSfL https://release.anza.xyz/stable/install)"
# Anchor via avm (pin 0.30.1 to match Anchor.toml):
cargo install --git https://github.com/coral-xyz/anchor avm --locked
avm install 0.30.1 && avm use 0.30.1
# A local wallet for the provider:
solana-keygen new -o ~/.config/solana/id.json
```

Then, from `packages/contracts/`:

```bash
pnpm install            # installs ts-mocha / chai / @coral-xyz/anchor for tests
anchor keys sync        # align declare_id! + Anchor.toml with your local keypair
anchor build --no-idl  # compiles the program for deploys; checked-in IDL stays intact
COPYFILE_DISABLE=1 anchor test   # local validator + tests/league_pool.ts
```

> `pnpm build` / `pnpm test` at the repo root are no-ops for this package (they
> print a reminder) because they must run without the native toolchain. The
> Anchor build/test is a dedicated QA step.

### Toolchain notes (reproducibility)

- **`Cargo.lock` pins `proc-macro2 = 1.0.95` and `rayon = 1.10`** on purpose.
  proc-macro2 ≥ 1.0.95 removes `Span::source_file`, which anchor-syn 0.30.1's
  IDL build calls. The deploy path therefore uses `anchor build --no-idl`; the
  checked-in IDL remains the client/test contract. rayon ≥ 1.11 requires rustc
  ≥ 1.80. The
  lock is committed (v3 format for the Solana 1.18 platform-tools cargo).
- **Host rustc for the IDL step:** anchor 0.30.1's IDL generation relies on
  `proc_macro::Span::source_file`, which newer rustc (≳ 1.80) removed from the
  compiler. Keep the checked-in IDL when building with `--no-idl`; run
  `COPYFILE_DISABLE=1 anchor test --skip-build` for the native test suite.
- **macOS:** `solana-test-validator` fails to unpack its genesis archive
  (`extra entry found: "._genesis.bin"`) unless `COPYFILE_DISABLE=1` is set —
  it stops macOS from writing AppleDouble `._` files into the archive.

### Test result

`anchor test` runs the full suite in `tests/league_pool.ts` on a local validator:
**20 passing** — 2 happy paths (create→join→lock→settle→claim; cancel→refund),
all 12 mandated attack cases (incl. sub-cases 4a/4b/4c, 6a/6b, 9a/9b), plus the
join-after-deadline and league-full guards. Attack case 8 pins
`sum(payouts) == total_pool` with the remainder on rank 1 for an odd pool.

## Attack test coverage (`tests/league_pool.ts`)

All money-critical cases are covered:

1. Double claim → error, no second transfer
2. Double join (same Member PDA) → error
3. Wrong mint at join → error
4. Foreign signer: settle by non-authority / claim for a foreign member PDA /
   create with a non-signing (forged) authority → error
5. Settle in the wrong state (still Open) → error; join after the deadline → error
6. Settle with a wrong-length winner list / a non-member as winner → error
7. Splits sum ≠ 10000 at create → error
8. Odd pool, 3 winners → `sum(payouts) == total_pool`, remainder to rank 1 (pinned)
9. Refund claim in Settled / winnings claim in Cancelled → error
10. Claim by a non-winner (claimable == 0) → error
11. No close instruction exists — a vault can never be closed with a balance
    (asserted via the IDL instruction list; after all claims the vault balance is
    0 but the account is intentionally left open)
12. Re-init attack on the League PDA → error; league-full guard

## Deliberately out of scope (see DECISIONS.md)

No rake/fee, no multi-token pools, no leave-with-refund while Open, no on-chain
dispute mechanism, no vault-close/rent-reclaim.

## So testest du den bezahlten Flow auf Devnet (Phase 3.1)

DEVNET ONLY, echtes Geld ist nie im Spiel. Voraussetzung: Solana-CLI mit einem
lokalen Keypair (`~/.config/solana/id.json`), auf Devnet konfiguriert
(`solana config set --url devnet`) und mit etwas SOL (`solana airdrop 2`).

**1. Test-USDC-Mint anlegen** (dein lokales Keypair wird Mint-Authority):

```
cd packages/contracts
node scripts/devnet-setup.mjs create-mint
```

Kopiere die ausgegebene Adresse nach `VITE_USDC_MINT` (apps/web/.env).

**2. Settlement-Authority erzeugen** (Co-Signer beim Erstellen + Signer beim
Settle/Lock/Cancel):

```
node scripts/devnet-setup.mjs gen-authority
```

- `VITE_SETTLEMENT_AUTHORITY` (Pubkey) → apps/web/.env
- `SETTLEMENT_AUTHORITY_SECRET` (JSON-Array oder base58) → supabase/functions/.env
  (NIEMALS in die Web-.env!). `SETTLE_SECRET` dort ebenfalls setzen (langer
  Zufallswert). Optional `VITE_DEV_LIFECYCLE=true` in apps/web/.env, um das
  Dev-Lifecycle-Panel (Lock/Settle/Cancel) auf bezahlten Ligen einzublenden.

**3. Wallets funden** — deine Phantom-Test-Wallets (Ersteller + Beitretende) mit
SOL (Gebühren) und je 100 Test-USDC:

```
node scripts/devnet-setup.mjs fund <MINT> <WALLET1,WALLET2,WALLET3>
```

**4. Durchklicken** (Web-App, Devnet-Cluster):

1. Ersteller: Liga-Wizard → Step 4 „Mit Einsatz" → Betrag setzen → „Liga
   erstellen". Das Wallet fragt EINE Bestätigung (Preistopf anlegen). Danach
   erscheint der Einladungs-Screen; die Liga ist `open`.
2. Ersteller + ≥3 Wallets (so viele wie Auszahlungsränge) treten über den
   Invite-Link bei und zahlen den Einsatz (BuyInSheet). Der Preistopf wächst live.
3. Ersteller: Liga-Detail → Verwaltung → „Liga starten" (sperrt den Beitritt,
   on-chain Lock).
4. Sobald alle Fixtures final sind: „Settle (dev)" im Dev-Panel (oder der
   settle-league-Cron). Gewinner sehen das Claim-Banner und holen ihren Gewinn.
5. Gegentest: Neue Liga mit weniger Beitretenden als Auszahlungsrängen anlegen,
   starten, „Settle (dev)" → Auto-Cancel; alle holen ihren Einsatz zurück
   (Refund-Banner).
