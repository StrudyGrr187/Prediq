# Prediq — Projekt-Kontext für Claude

Web3-Tippspiel-Plattform: Kicktipp-Prinzip + Solana-Wallets + USDC-Preispool
im On-Chain-Escrow. **Devnet only** bis Audit + Rechtsprüfung.

## Stack (FIX — nicht abweichen)

Vue 3.5 + Vite + TS strict · Tailwind v4 · motion-v (GSAP nur Hero) ·
Pinia + TanStack Query · @solana/wallet-adapter · SIWS-Auth via Edge Function ·
Supabase (Postgres + RLS, Realtime, Edge Functions) · Anchor auf Devnet ·
API-Football · Cloudflare Pages · pnpm workspaces.

## Regeln

- TypeScript strict, Zod an jeder API-Grenze, keine `any`
- Scoring-Engine zu 100 % getestet (verteilt Geld); Anchor-Tests inkl. Angriffsfälle
- Design-Tokens: `packages/shared/src/design-tokens/theme.css` ist Single Source
- Copy: Deutsch, sentence case, aktive Verben, kein Krypto-Jargon im UI
- Entscheidungen in `DECISIONS.md` dokumentieren, `.env.example` pflegen
- Nach jedem UI-Milestone: Screenshots 1440 px + 390 px, Self-Review, eine Iteration
- Jede Phase: eigener Branch, Tests grün vor Commit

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

## Wichtige Pfade

- SIWS-Message-Format: `packages/shared/src/siws.ts` **und** (Kopie!)
  `supabase/functions/_shared/siws.ts` — immer beide ändern
- Scoring-Engine: `packages/shared/src/scoring.ts` **und** (Kopie!)
  `supabase/functions/_shared/scoring.ts` — immer beide ändern; die Parity- +
  Matrix-Tests in `packages/shared/src/__tests__/scoring*.test.ts` pinnen sie
- API-Football-Mapping: `supabase/functions/_shared/api-football.ts` (pure,
  wird direkt aus dem Shared-Vitest getestet)
- DB-Schema: `supabase/migrations/` · Auth-Flow: `apps/web/src/stores/auth.ts`
