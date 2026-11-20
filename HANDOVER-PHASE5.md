# Prediq — Handover für nächste ChatGPT-Session

## Kurzstatus

Prediq ist eine Vue/Vite-App mit Supabase SIWS-Auth und einem Solana-Devnet-
Escrow-Programm für bezahlte Tippspiel-Ligen.

Kostenlose Ligen funktionieren. Der bezahlte Liga-Erstellungsflow scheitert
aktuell noch beim Backend-Aufruf `cosign-create-league` mit HTTP 400.

Der Fehler passiert nach dem erfolgreichen Anlegen des bezahlten DB-Drafts und
vor der Phantom-Transaktionssignatur. Der User sieht aktuell sinngemäß:

```text
Liga erstellen — Hat nicht geklappt. Nochmal versuchen?
POST /functions/v1/cosign-create-league → 400
```

## Aktueller Git-Stand

- Branch: `phase-4-social-polish`
- Letzter Commit: `7757277 Fix duplicate cosign error copy keys`
- Relevante vorherige Commits:
  - `3faf4cc Fix notification subscriptions and creator binding status`
  - `7e5b7f0 Fix realtime channel lifecycle and cosign errors`
  - `8975581 Harden launch gates and local contract tests`
- Working tree war zuletzt sauber.

## Bereits verifiziert

- `pnpm typecheck` ✅
- `pnpm lint` ✅
- `pnpm test` ✅ — 109 Tests
- `pnpm build` ✅
- `pnpm release:check` war grün vor den letzten kleinen Frontend-Copy-Änderungen
- `RUSTUP_TOOLCHAIN=1.78.0 COPYFILE_DISABLE=1 pnpm exec anchor test --skip-build` ✅ — 20 Tests
- Devnet-Smoke-Test ✅:
  - create → 3 joins → lock → settle → 3 claims
  - create → join → cancel → refund
- Devnet-Programm:
  `GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq`
- Test-Mint in `apps/web/.env` und `supabase/functions/.env` ist identisch.
- Settlement Authority in Frontend und Function ist identisch.
- Lokales Supabase-Reset mit allen Migrationen läuft sauber.

## Bekannte Fixes

### Realtime

`apps/web/src/composables/useNotifications.ts` wurde geändert:

- `supabase.removeChannel()` statt nur `unsubscribe()`
- eindeutige Channel-Topics pro Subscription-Generation
- kein rekursiver `removeChannel()`-Aufruf aus dem Subscribe-Callback

Der ursprüngliche Fehler war:

```text
cannot add postgres_changes callbacks ... after subscribe()
RangeError: Maximum call stack size exceeded
```

### Binding-RPC

Neue Migration:

`supabase/migrations/20261120000001_binding_status_creator.sql`

`league_binding_status` erlaubt jetzt Creator **oder** Member. Das ist nötig,
weil bezahlte Ligen zunächst als Draft angelegt werden und der Creator vor dem
On-Chain-Join absichtlich noch kein `league_members`-Row besitzt.

### Cosign-Fehlerdiagnose

`apps/web/src/lib/leagues.ts` versucht jetzt, den konkreten Error-Code aus der
Function-Antwort zu extrahieren. Unterstützte Codes sind u. a.:

`wrong_program`, `league_id_mismatch`, `buy_in_mismatch`,
`max_members_mismatch`, `deadline_mismatch`, `splits_mismatch`,
`wrong_creator`, `wrong_authority`, `wrong_fee_payer`, `wrong_league_pda`,
`unexpected_ix_count`, `wrong_instruction`, `undecodable_args`.

## Relevante Implementierung

Frontend:

- `apps/web/src/components/leagues/LeagueWizard.vue`
  - erstellt zuerst DB-Draft
  - `computeJoinDeadlineUnix()`
  - ruft danach `useCreatePaidLeague()` auf
- `apps/web/src/lib/pool.ts`
  - baut unsigned `create_league` Instruction
  - serialisiert Transaktion
  - ruft Cosign-Function auf
- `apps/web/src/lib/leagues.ts`
  - `cosignCreateLeague()`
- `apps/web/src/components/leagues/CreateLeagueSheet.vue`
  - Wallet-Flow / Fehleranzeige

Backend:

- `supabase/functions/cosign-create-league/index.ts`
- `supabase/functions/_shared/pool.ts`
- `supabase/functions/_shared/user-auth.ts`
- `supabase/migrations/20260714000001_pool_escrow.sql`
- `supabase/migrations/20260715000001_paid_lifecycle.sql`

## Cosign-Validierungen in Reihenfolge

In `cosign-create-league/index.ts` werden geprüft:

1. JWT/User auflösen
2. Liga-Draft laden
3. Creator und Status prüfen
4. Transaction Base64 dekodieren
5. exakt eine Instruction
6. Program-ID
7. Anchor-Discriminator
8. Borsh-Args
9. League-ID
10. Buy-in
11. Max-Members
12. Join-Deadline
13. Payout-Splits
14. League-PDA
15. Creator-Key
16. Settlement-Authority-Key
17. Fee-Payer

## Wahrscheinlich nächster Debug-Schritt

Die nächste Session soll den **konkreten 400-Response-Code** sichtbar machen.

1. Dev-Server starten:

```bash
pnpm exec supabase start
pnpm functions:serve
pnpm dev --host 127.0.0.1
```

2. Browser hart reloaden.
3. Eine komplett neue bezahlte Liga erstellen.
4. Im Dialog den jetzt konkreten Fehlercode ablesen.
5. Falls der Dialog weiterhin generisch bleibt, in
   `cosignCreateLeague()` temporär/logisch den `FunctionsHttpError.context`
   sowie den Response-Body direkt ausgeben.
6. Zusätzlich im Network-Tab die Response von
   `/functions/v1/cosign-create-league` öffnen.

Die wahrscheinlichsten Ursachen sind aktuell:

- `deadline_mismatch`
- `unexpected_ix_count`
- `wrong_program`
- `wrong_authority`
- eine nicht lesbare Error-Response des Supabase-JS-Clients

## Wichtiger Hinweis

Bei jedem bezahlten Fehlversuch bleibt aktuell ein DB-Draft zurück. Beim Testen
immer eine neue Liga verwenden oder alte `status=draft`-Rows lokal ignorieren.

Mainnet bleibt bewusst gesperrt: erst externes Contract-Audit und rechtliche
Prüfung. Der aktuelle Scope ist Solana Devnet.
