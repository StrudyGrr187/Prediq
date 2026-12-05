# Prediq Hybrid-Wallet — Architektur (Phase 7)

> **Status:** Testnet only (Solana Devnet, eigener Test-USDC-Mint). Kein Echtgeld.
> Abgestimmt zwischen Claude und Codex in drei Runden. Abweichungen und offene Punkte
> stehen am Ende.

## Ziel

Prediq bekommt das Wallet-Modell großer Krypto-Plattformen: Guthaben liegt **off-chain in einem
Ledger**. Buy-ins, Gewinne und Rückzahlungen passieren dadurch sofort, ohne Wallet-Signatur und
ohne Gas. **Ein- und Auszahlungen laufen on-chain.** Login per Google, E-Mail-Link oder Wallet.
Alles ist auf Testnet vollständig spielbar: Test-Guthaben, simulierte Spiele, Admin-Panel und
Monitoring.

```
 Google / E-Mail / Wallet (SIWS)
              │  eine kanonische Supabase-User-ID
              ▼
 ┌──────────────────────── Off-chain (Postgres) ────────────────────────┐
 │  Ledger (Double-Entry, append-only)                                   │
 │   user_cash ──buy-in──▶ league_pool ──payout──▶ user_cash             │
 │      ▲  │                                                             │
 │ Gutschrift  Auszahlungs-Hold ──▶ withdrawals_pending                  │
 └──────┼──┼─────────────────────────────────────────────────────────────┘
        │  │
 ┌──────┴──▼───────────── On-chain (Solana Devnet) ─────────────────────┐
 │ Deposit-Adresse pro User ──Sweep──▶ Treasury ──Transfer──▶ Ziel-Wallet│
 └───────────────────────────────────────────────────────────────────────┘
```

## Bausteine

### 1. Identität

- Die **Supabase-User-ID ist die einzige Kontoidentität.** Google, Magic Link und SIWS sind nur
  Wege, sich anzumelden.
- `users.wallet_address` ist **nullable und unique**. Einmal gesetzt, ist es **unveränderlich**
  (Trigger), und nur `service_role` darf es setzen.
- Wallet verknüpfen läuft über `link-wallet`: Der Nonce ist an `auth.uid()` und die Wallet
  gebunden, SIWS prüft Domain, URI-Origin und Cluster strikt. Bei einer Kollision kommt
  `wallet_taken`. Konten werden nicht automatisch zusammengeführt.
- E-Mail-Login läuft über Magic Link mit PKCE (`/auth/callback`). Die Mails sind deutsch
  (`supabase/templates/`). Google ist ein normaler Supabase-OAuth-Provider.
- Ein Trigger auf `auth.users` legt das Profil an. Admins stehen in einer eigenen Tabelle
  `admin_users`, die nur `service_role` beschreibt.

### 2. Assets und Ledger

- `assets(code, kind, mint, cluster, decimals)`. Start mit `TUSDC` (Test-USDC, Devnet, 6 Decimals).
  Später sind virtuelle Assets wie Gold- und Sweeps-Coins möglich (Sweepstakes-Modell).
- `ledger_accounts`: User-Konten (`user_cash`), Liga-Pools (`league_pool`) und Systemkonten
  (`treasury`, `faucet`, `withdrawals_pending`, `adjustments`) pro Asset. Jeder Scope ist unique.
- `ledger_transactions`: `operation`, `idempotency_key` (unique), `payload_hash`, `actor`,
  `reversal_of`, `metadata`.
- `ledger_entries`: **append-only**, Trigger blockt UPDATE und DELETE.
- Gebucht wird nur über die interne Funktion `ledger_post`:
  - Summe je Asset = 0
  - Konten werden in fester Reihenfolge gesperrt, das schließt Deadlocks aus
  - User-, Pool- und Pending-Konten werden nie negativ
  - gleicher Key mit gleichem Payload → bestehende Transaktion; gleicher Key mit anderem Payload → Fehler
- Korrekturen laufen nur als Gegenbuchung, nie als Update.
- Invarianten prüft ein Job:
  - Summe je Transaktion = 0
  - `balance` = Summe der Entries
  - keine negativen Konten
  - `withdrawals_pending` = Summe der offenen Auszahlungen

### 3. Einzahlung (on-chain → Ledger)

- **Deposit-Adresse pro User:** Das Keypair wird deterministisch aus `DEPOSIT_MASTER_SECRET`
  abgeleitet (HMAC, Edge-Function-Secret). Gespeichert wird nur der Pubkey.
  **Testnet-Kompromiss**, für Produktion siehe „Offene Punkte".
- `deposit-scan` läuft per Cron und auf Abruf („Einzahlung prüfen"):
  1. Saldo des Token-Kontos der Deposit-Adresse lesen
  2. Mint und Token-Program prüfen
  3. Sweep zur Treasury bauen (Fee-Payer = Treasury)
  4. Signatur **vor** dem Senden speichern
  5. auf `finalized` warten
  6. gutschreiben mit dem Key `deposit:<sweep_sig>`
- Abgebrochene Sweeps klärt ein Retry über den Signatur-Status. Eine Doppelgutschrift ist durch
  den Idempotency-Key ausgeschlossen.

### 4. Auszahlung (Ledger → on-chain)

- `request-withdrawal` prüft die Zieladresse (on-curve, nicht die Treasury, keine
  Deposit-Adresse) und die Limits und bucht dann einen Hold: `user_cash → withdrawals_pending`. Die Auszahlungszeile
  ist die Referenz des Holds.
- Limits aus `app_config`: `min_withdrawal` (1 USDC), `withdrawal_daily_limit` (500 USDC pro
  24 Std.), `withdrawal_auto_approve_max` (50 USDC). Gesperrte Konten können nicht auszahlen.
- **Zustände** (CHECK + Trigger: Endzustände sind unveränderlich):

  ```
  held ──Admin "Freigeben"──▶ approved ──▶ signed ──▶ submitted ──▶ settled
   │   (≤ 50 USDC: sofort approved)        │           │
   ├─ Nutzer "Stornieren" ─▶ cancelled      └─ Blockhash abgelaufen, Signatur unbekannt ─▶ failed
   └─ Admin "Ablehnen" ────▶ rejected
  ```

  - `signed`: Transaktion gebaut, Signatur **und** Raw-Tx gespeichert (CHECK), noch nicht gesendet.
  - `settled` braucht die Abschlussbuchung `withdrawals_pending → treasury` (`complete_tx`).
  - `failed`, `rejected` und `cancelled` brauchen die Rückbuchung
    `withdrawals_pending → user_cash` (`reversal_tx`). Das Guthaben ist danach sofort wieder da.

- `process-withdrawals` (Cron jede Minute, eine Auszahlung braucht also ein bis zwei Minuten):
  1. Auszahlungen mit `FOR UPDATE SKIP LOCKED` holen
  2. Transfer bauen, Signatur und Raw-Tx speichern (`signed`), dann senden (`submitted`)
  3. auf `finalized` warten, dann `settled`
  4. Nach einem Absturz wird dieselbe Raw-Tx erneut gesendet. Es entsteht nie eine zweite
     Transaktion für dieselbe Auszahlung.
  5. „Abgelaufen" prüft erst die finalisierte Blockhöhe, dann den Signatur-Status. Umgekehrt
     könnte die Transaktion zwischen beiden Abfragen landen und trotzdem storniert werden (doppelt
     ausgezahlt). Gilt genauso für Deposit-Sweeps.

### 5. Ligen im Ledger-Modus

- `leagues.custody = 'ledger'` ist Standard für bezahlte Ligen. `'onchain'` (das alte
  Anchor-Escrow) bleibt als isolierter Legacy-Pfad bestehen, ist für neue Ligen aber abgeschaltet.
- `create_league` (RPC) validiert alle Felder. Bei bezahlten Ligen zahlt der Ersteller seinen
  Einsatz atomar mit.
- Beitritt per Code: Der Einsatz geht atomar `user_cash → league_pool`, mit `FOR UPDATE` auf der Liga.
- **Liga-Zeitraum** `matchday_from`/`matchday_to`. Danach richten sich Tipps, Wertung und Settlement.
- **Lock** zum ersten Anpfiff im Zeitraum (Job), oder vorher manuell durch den Ersteller. Hat die
  Liga beim Lock weniger Mitglieder als Gewinnränge, wird sie automatisch storniert und alle
  bekommen ihren Einsatz zurück.
- Der Ersteller darf nur im Status „offen" stornieren.
- **Settlement in SQL** (nur `service_role`):
  - Advisory Lock, alle Spiele im Zeitraum müssen final sein
  - Ranking wie die Tabelle (`compareForRank` in `scoring.ts`): Punkte, exakte Treffer,
    Tordifferenz-Treffer, Tendenz-Treffer, Anzahl Tipps, zuletzt `user_id` (Byte-Order)
  - Payout `floor(pool × bps / 10000)`, der Rest an Platz 1 (identisch zu `computePayouts`)
  - **Snapshot** in `league_payouts`, idempotent
  - Alle Spiele im Zeitraum abgesagt: keine Auszahlung nach 0 Punkten, sondern Storno mit voller
    Rückzahlung (`no_matches_played`)

### 6. Simulierte Spiele

- `competitions.provider` (`api_football` | `simulated`). Der Wettbewerb „Prediq Testliga" hat
  fiktive Teams.
- Simulierte Fixtures bekommen IDs ab 9 000 000 000 (CHECK). Damit gibt es keine Kollision mit
  API-Football.
- `simulate-fixtures`:
  - `generate`: Spieltag mit Anstoß in X Minuten
  - `tick`: Status `live`, danach `finished` mit realistisch verteiltem Ergebnis
  - `set_result`: Ergebnis manuell setzen
- `fixtures.locked_at` wird nie zurückgesetzt: Einmal angepfiffen bleibt gesperrt.
- Ein kompletter Liga-Zyklus dauert damit etwa 15 Minuten.

### 7. Admin-Panel und Monitoring

- `/admin`, nur für `admin_users`. Jede Admin-Aktion wird im append-only `admin_audit_log`
  festgehalten.
- Seiten:
  - Übersicht: KPIs, Solvenz, Jobs
  - Nutzer: Guthaben, Ledger, Korrektur mit Pflicht-Begründung
  - Auszahlungen, Einzahlungen, Ligen
  - Testspiele
  - System: Jobs, Flags
- `job_runs`, dazu Leases gegen überlappende Läufe. Die Function `health` liefert 200 oder 503
  für Uptime-Monitore.
- **Solvenz:** Treasury-Saldo on-chain ≥ User-Guthaben + Pools + offene Auszahlungen.
  - Test-Guthaben aus dem Faucet zählt **voll** mit: Es lässt sich on-chain auszahlen und geht
    dann aus der Float der Treasury. Würde man es abziehen, bliebe eine echte Lücke unsichtbar.
  - `ledger_liabilities()` zeigt zusätzlich, woher das Geld stammt (Einzahlungen, Faucet,
    Korrekturen). Das ist eine Aufschlüsselung, keine zweite Solvenzformel.

### 8. Scheduler

- Ein eigener `pg_cron`-Job pro Domäne. Jeder ruft über `pg_net` seine Edge Function mit
  `x-cron-secret` auf; URL und Secret liegen in Supabase Vault.
- Kein All-in-one-Orchestrator für Geldbewegungen.
- Jobs (Migration `20261202000007_ops.sql`):
  - jede Minute: `sim`, `league_lifecycle`, `score-leagues`, `deposit-scan`, `process-withdrawals`
  - alle 5 Min.: `invariants`; alle 15 Min.: Ergebnis-Sync; alle 6 Std.: Spielplan-Sync
  - stündlich: `maintenance`
- `pnpm testnet:setup` schreibt Functions-URL und `CRON_SECRET` in den Vault. Lokal zeigt die URL
  auf `http://host.docker.internal:54321/functions/v1`, weil pg_net im Docker-Container läuft.

## Offene Punkte vor Produktion (nicht Teil des Testnet-MVP)

- **Custody:** HMAC-abgeleitete Deposit-Keys aus einem Secret sind nur für Testnet vertretbar.
  Für Produktion braucht es KMS/HSM oder einen Custody-Anbieter (MPC), Hot-/Cold-Trennung der
  Treasury und Auszahlungslimits.
- Vier-Augen-Prinzip für Admin-Korrekturen und große Auszahlungen.
- Webhooks (z. B. Helius) als Beschleuniger. Der Chain-Scan bleibt die Quelle der Wahrheit.
- Recht: Ein verwahrendes Wallet mit Einsätzen ist reguliert (Glücksspiel, MiCA/CASP, Geldwäsche).
  Der realistische Weg ist B2B: Prediq als Spiel-/Feature-Anbieter, der sich an das Wallet und
  die Lizenz eines Operators anbindet (Seamless-Wallet-API: debit/credit/rollback mit
  Idempotency-Key).
