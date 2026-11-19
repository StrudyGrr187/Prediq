# Phase 5 — Devnet E2E & Release-Härtung

## Ziel

Der komplette bezahlte Flow läuft reproduzierbar auf Solana Devnet und ist
vor einem öffentlichen Test sauber abgesichert. Phase 5 startet erst nach
dem erfolgreichen On-Chain-Smoke-Test; UI-Polish ist danach der letzte Schritt.

## Reihenfolge

1. **Devnet-E2E-Gate** — `create → join → lock → settle → claim` und
   `create → join → cancel → refund` mit dem deployten Programm ausführen.
2. **Frontend-Integration** — denselben Flow mit Phantom/Solflare und der
   produktiven Supabase-Edge-Function-Kette durchklicken.
3. **Release-Härtung** — Secrets, Origin-/JWT-Konfiguration, Cron-/Settlement-
   Guards, Idempotenz und Fehlermeldungen prüfen.
4. **QA & Performance** — Monorepo-Checks, Anchor-Angriffstests, Mobile-Test
   und Vite-Bundle-Aufteilung dokumentieren.

## Aktueller Stand

- [x] Devnet-Smoke-Test als `pnpm --filter @prediq/contracts devnet:smoke`
      angelegt.
- [x] `league_pool` auf Devnet deployt: `GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq`.
- [x] Release-Gates als `pnpm release:check` und GitHub-Workflow automatisiert.
- [x] Vite-Chunking gehärtet; kein JS-Chunk über 500 kB nach Minifizierung.
- [x] Smoke-Test erfolgreich ausgeführt; der öffentliche RPC kann bei
      Wiederholungen zeitweise mit `429` rate-limiten.
- [x] Anchor-Security-Suite lokal grün: 20 Tests, inklusive der 12
      festgelegten Angriffsfälle.
- [x] Supabase lokal reproduzierbar: alle Migrationen resetten sauber,
      Competitions-REST und `siws-nonce` antworten erfolgreich.
- [ ] Browser-E2E mit echter Wallet-Signatur.
- [x] Release-Checkliste als `pnpm release:check` und CI-Gate dokumentiert.

## Exit-Kriterien

- Beide Devnet-Smoke-Szenarien bestehen und die Vaults sind danach leer.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` sind grün.
- `RUSTUP_TOOLCHAIN=1.78.0 COPYFILE_DISABLE=1 anchor test --skip-build` ist grün
  (20 Tests).
- Keine Secrets in Git; Devnet-only-Hinweise bleiben sichtbar.
- Der bezahlte Flow ist mit einer echten Test-Wallet nachvollziehbar.
