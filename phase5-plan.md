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
- [ ] Smoke-Test erfolgreich ausgeführt — benötigt noch ausreichend SOL auf
      dem lokalen Test-Payer für Wallet-Funding und Account-Rent.
- [ ] Browser-E2E mit echter Wallet-Signatur.
- [ ] Release-Checkliste und CI-Gate.

## Exit-Kriterien

- Beide Devnet-Smoke-Szenarien bestehen und die Vaults sind danach leer.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` sind grün.
- `COPYFILE_DISABLE=1 anchor test --skip-build` ist grün.
- Keine Secrets in Git; Devnet-only-Hinweise bleiben sichtbar.
- Der bezahlte Flow ist mit einer echten Test-Wallet nachvollziehbar.
