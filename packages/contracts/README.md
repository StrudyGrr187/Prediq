# @prediq/contracts — `league_pool` Anchor program

Scaffold placeholder — the Anchor program is built in **Phase 3**.

## Scope (MVP, Devnet only)

- `create_league(config)` — League PDA + USDC vault (token account owned by PDA), buy-in amount, payout splits (basis points, sum = 10000), member limit, deadline
- `join_league()` — transfers buy-in USDC into the vault, creates member PDA, enforces limit + deadline
- `settle_league(winners[], amounts[])` — only callable by `settlement_authority`, pays out splits, closes vault
- `cancel_league()` — refunds all members if the league never starts
- Events on every state change for frontend indexing

## Rules

- Checked math everywhere, no `unwrap()` in instructions, constraints via Anchor attributes
- `anchor test` covers every instruction path incl. attack cases: double join, settle before deadline, wrong authority, split sum ≠ 10000

## ⚠️ Security & trust model

- **MVP uses a centralized `settlement_authority` (backend signer).** Decentralized
  oracle settlement is post-MVP. This is communicated honestly in the UI
  ("verifiziert durch Plattform").
- **NO MAINNET DEPLOY WITHOUT AN EXTERNAL AUDIT.** This program custodies user
  funds. Devnet only until a professional third-party audit has been completed
  and regulatory/legal review (gambling law, AT/EU) has been obtained.
