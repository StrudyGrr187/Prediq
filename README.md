# Prediq

Kicktipp-Prinzip + Wallets: private Tippspiel-Ligen mit Krypto-Buy-ins und
transparentem On-Chain-Preispool (Solana Devnet, USDC).

> ⚠️ **Devnet only.** Kein Mainnet-Deploy ohne externes Contract-Audit und
> rechtliche Einschätzung (Glücksspielrecht AT/EU). Siehe `packages/contracts/README.md`.

## Struktur

- `apps/web` — Vue 3.5 + Vite + TypeScript + Tailwind v4
- `packages/shared` — Zod-Schemas, Types, Design-Tokens (Single Source)
- `packages/contracts` — Anchor-Programm `league_pool` (Phase 3)
- `supabase/` — Migrations, RLS, Edge Functions (SIWS-Auth, später Scoring)

## Entwicklung

```bash
pnpm install

# Lokales Supabase (braucht Docker)
pnpm db:start                 # startet Postgres + Auth + Functions, wendet Migrations an
cp .env.example apps/web/.env # URL + anon key aus `supabase status` eintragen
pnpm functions:serve          # SIWS edge functions lokal

pnpm dev                      # http://localhost:5173
```

Checks: `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build`

## Auth-Flow (SIWS)

Wallet verbinden (Phantom/Solflare) → Nonce von `siws-nonce` → Wallet signiert
SIWS-Message → `siws-verify` prüft ed25519-Signatur + Nonce und mintet eine
Supabase-Session. Kein Passwort, keine E-Mail.

## Phasen

0. ✅ Fundament: Monorepo, Tokens, App-Shell, Wallet + SIWS
1. Ligen (ohne Chain) · 2. Predictions + Scoring + Live-Leaderboard ·
2. On-Chain-Preispool (Devnet) · 4. Social + Polish
