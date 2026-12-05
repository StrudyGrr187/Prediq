# Prediq — Projekt-Kontext für Claude

Web3-Tippspiel-Plattform: Kicktipp-Prinzip + USDC-Preispool im Hybrid-Wallet
(Guthaben im Off-chain-Ledger, Ein- und Auszahlung on-chain) + Login per Google,
E-Mail-Link oder Solana-Wallet. **Devnet only** bis Audit + Rechtsprüfung.

## Stack (FIX — nicht abweichen)

Vue 3.5 + Vite + TS strict · Tailwind v4 · motion-v (GSAP nur Hero) ·
Pinia + TanStack Query · @solana/wallet-adapter · Supabase Auth (Google, Magic
Link mit PKCE) + SIWS via Edge Function · Supabase (Postgres + RLS, Realtime,
Edge Functions, pg_cron + pg_net + Vault) · Double-Entry-Ledger in Postgres ·
Devnet-Test-Mint TUSDC · Anchor auf Devnet (Legacy-Escrow) · API-Football +
simulierte Testliga · Cloudflare Pages · pnpm workspaces.

## Regeln

- TypeScript strict, Zod an jeder API-Grenze, keine `any`
- Scoring-Engine zu 100 % getestet (verteilt Geld); Anchor-Tests inkl. Angriffsfälle
- Design-Tokens: `packages/shared/src/design-tokens/theme.css` ist Single Source
- Copy: Deutsch, sentence case, aktive Verben, kein Krypto-Jargon im UI
- Entscheidungen in `DECISIONS.md` dokumentieren, `.env.example` pflegen
- Nach jedem UI-Milestone: Screenshots 1440 px + 390 px, Self-Review, eine Iteration
- Jede Phase: eigener Branch, Tests grün vor Commit
- Geld bewegt sich NUR über `ledger_post` (Summe 0, Idempotency-Key); Korrekturen
  sind Gegenbuchungen, nie Updates. Admin-RPCs rufen `assert_admin()` als Erstes auf.

## Status

- Phase 0 (Fundament) abgeschlossen: Monorepo, Schema + RLS, SIWS-Auth, App-Shell
- Phase 1 (Ligen ohne Chain) abgeschlossen: Wizard, Invite-Links/-Codes,
  Join-Preview, Detailseite, Admin light — Membership-Writes NUR via
  SECURITY-DEFINER-RPCs (keine INSERT-Policy auf league_members!)
- Phase 2 (Predictions + Scoring) abgeschlossen: API-Football-Sync pro
  Competition, Tipp-UI (Matchday-View + Auto-Save), deterministische
  Scoring-Kaskade (100 % getestet), Signature-Leaderboard mit Realtime + FLIP.
  Prediction-Writes NUR via `upsert_prediction` (SECURITY DEFINER).
- Phase 3 (On-Chain-Escrow) abgeschlossen: Anchor-Programm league_pool,
  Co-Sign-Erstellung, On-Chain-Join-Verifikation, Claim-Muster, Settlement & Refund.
- Phase 4 (Social + Polish) abgeschlossen: Hardening (previous_rank Staleness,
  timing-safe Secrets, Auto-Save-Guard, Timeout), User-Stats & Dashboard-Feed RPCs,
  Profil v2 mit Username-Editor & Historie, In-App-Notifications (Realtime),
  DiscoverView für öffentliche Ligen mit Suche & Filter.
- Phase 5/6 (Devnet-E2E, Browser-Lifecycle): siehe `phase5-plan.md`,
  `phase6-plan.md`, `HANDOVER-PHASE5.md`.
- Phase 7 (Hybrid-Wallet) in Arbeit auf `phase-7-hybrid-wallet`, lokal end to end
  verifiziert: Ledger, Kasse (Test-Guthaben, Einzahlung, Auszahlung), Ledger-Ligen
  mit Spieltag-Zeitraum, Google-/E-Mail-Login, simulierte Spiele, Admin-Panel +
  Monitoring. Architektur: `docs/HYBRID-WALLET.md`, Launch: `LAUNCH-PLAN.md`.

## Wichtige Pfade

- SIWS-Message-Format: `packages/shared/src/siws.ts` **und** (Kopie!)
  `supabase/functions/_shared/siws.ts` — immer beide ändern
- Scoring-Engine: `packages/shared/src/scoring.ts` **und** (Kopie!)
  `supabase/functions/_shared/scoring.ts` — immer beide ändern; die Parity- +
  Matrix-Tests in `packages/shared/src/__tests__/scoring*.test.ts` pinnen sie
- API-Football-Mapping: `supabase/functions/_shared/api-football.ts` (pure,
  wird direkt aus dem Shared-Vitest getestet)
- DB-Schema: `supabase/migrations/` · Auth-Flow: `apps/web/src/stores/auth.ts`
- Ledger + Ligen: `supabase/migrations/20261202000003_ledger.sql`,
  `…05_ledger_leagues.sql` · Custody (Deposit/Withdrawal): `…06_custody.sql` +
  `supabase/functions/_shared/custody.ts` · Admin + Cron: `…07_ops.sql`
- Geld-SQL-Tests: `supabase/tests/ledger.test.sql` (pgTAP, `pnpm test:db`, braucht
  laufendes lokales Supabase; läuft in einer Transaktion mit Rollback)
- Testnet-Setup: `pnpm testnet:setup [--admin <email>] [--write-env]`,
  `pnpm testnet:fund <wallet> [amount]` (`packages/contracts/scripts/setup-testnet.mjs`)
