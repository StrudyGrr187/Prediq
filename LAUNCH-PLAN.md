# Prediq — Launch-Plan

> **Stand:** 2026-12-02 · **Basis:** Branch `phase-4-social-polish` inkl. der uncommitteten Phase-6-Änderungen
> **Entstanden aus:** zwei unabhängigen Reviews (Claude + Codex) und einer zweiten Abstimmungsrunde.
> Die kritischen Sicherheitsfunde wurden live gegen die lokale Supabase-DB geprüft (Transaktion mit Rollback).
> `pnpm typecheck` ✅ · `pnpm test` ✅ 109 Tests (alle in `packages/shared`, Web-App hat 0 Tests)

---

## 0. Nachtrag 2026-12-03 — Stand nach Phase 7 (Hybrid-Wallet)

Branch `phase-7-hybrid-wallet`, noch **nicht committet**. Lokal end to end verifiziert (Devnet):
Login per Magic Link, Test-Guthaben, Einzahlung mit Sweep, Auszahlung (automatisch und per
Admin-Freigabe, on-chain geprüft), bezahlte Ledger-Liga mit drei Spielern bis zur Auszahlung,
Admin-Panel und Health-Check. Architektur: `docs/HYBRID-WALLET.md`, Entscheidungen:
`DECISIONS.md` → Phase 7.

**Erledigt:**

- SEC-01, SEC-02, SEC-03, SEC-04, SEC-05 (Policy-Teil), SEC-11 — Migration
  `20261202000001_security_hardening.sql`
- ESC-01 — `settle-league` importiert `Buffer` aus `node:buffer`
- GIT-03 — der Creator-or-member-Guard steht in `20261120000003_phase6_schedule_status.sql`
- OPS-04 — `pg_cron` + `pg_net` + Vault für alle Jobs (lokal laufend; in der Cloud fehlt nur
  `pnpm testnet:setup --functions-url <cloud-url>`)

**Durch das Hybrid-Wallet entschärft:** Neue bezahlte Ligen laufen über den Ledger, das
Anchor-Escrow ist für neue Ligen abgeschaltet. SEC-06, SEC-07 und die übrigen ESC-Punkte
betreffen nur noch den Legacy-Pfad. Für den Testbetrieb ersetzt die simulierte „Prediq Testliga"
die fehlenden Live-Daten (GAME-01 bleibt für echte Ligen offen).

**Neu offen durch Phase 7:**

- Custody für Produktion: KMS/MPC statt HMAC-abgeleiteter Deposit-Keys, Hot-/Cold-Treasury
- Vier-Augen-Prinzip für Korrekturen und große Auszahlungen
- Google-OAuth-Client anlegen (lokal ausgeschaltet)
- Ledger-SQL-Tests in CI: 67 pgTAP-Tests gibt es (`pnpm test:db`), sie laufen aber nur lokal;
  Worker-Pfade (deposit-scan, process-withdrawals) haben noch keine gemockten Tests

**Weiter offen:** GIT-01 (nichts gepusht), OPS-01/02/03/05, alle LEGAL-Punkte, GAME-01.

---

## 1. Kurzfassung

**Prediq ist noch nicht veröffentlichungsreif, aber näher dran, als diese Liste lang ist.**
Der Kern steht: Tipp-Flow, deterministische Scoring-Engine (100 % Coverage), Anchor-Programm
mit 20 Angriffstests, reproduzierbarer Devnet-Smoke-Test. Es fehlen drei Dinge:

1. **Ein kleiner, aber kritischer Sicherheitsblock.** Mehrere Datenbankrechte sind zu weit
   offen. Die schwersten Funde sind live bestätigt: Nutzer können ihre eigene Wallet-Adresse
   überschreiben, Paid-Beitritte lassen sich ohne Zahlung eintragen, und alle 23
   SECURITY-DEFINER-Funktionen sind anonym aufrufbar. Dazu kommt ein Laufzeitfehler, der jedes
   Settlement scheitern lässt. **Aufwand: ca. 3–4 Tage.**
2. **Der Produktionsbetrieb existiert noch nicht.** Es gibt kein Supabase-Cloud-Projekt, kein
   Hosting, keinen Scheduler und keine aktuellen Spieldaten: Der API-Football-Free-Plan liefert
   nur die Saisons 2022–2024.
3. **Das rechtliche Minimum fehlt** (Impressum, Datenschutz, Nutzungsbedingungen). Für Echtgeld
   kommt die Grundsatzfrage hinzu, ob ein Tippspiel mit Einsatz in DE/AT ohne
   Glücksspiel-Erlaubnis überhaupt betrieben werden darf.

**Empfehlung (Claude und Codex einig):** in drei Stufen veröffentlichen.

| Stufe                       | Inhalt                                                    | Zielgruppe | Realistisch ab heute   |
| --------------------------- | --------------------------------------------------------- | ---------- | ---------------------- |
| **A — Free-Beta**           | Kostenlose Ligen, aktuelle Saison, echte Spielpläne       | öffentlich | ca. 4–5 Wochen         |
| **B — Paid-Pilot (Devnet)** | Bezahlte Ligen mit Test-USDC, nur für eingeladene Wallets | Allowlist  | ca. +3–4 Wochen nach A |
| **C — Echtgeld (Mainnet)**  | Echte USDC-Einsätze                                       | öffentlich | offen, eher Monate     |

Stufe C ist ein eigenes Projekt mit Rechtsgutachten, Lizenzfrage und externem Audit. Sie ist
nicht der nächste Schritt. Das Rechtsgutachten sollte trotzdem **jetzt** angefragt werden, weil
es die längste Vorlaufzeit hat und darüber entscheidet, ob Stufe C überhaupt kommt.

### Die 10 wichtigsten Blocker

| #   | Blocker                                                                | ID          | Gate   |
| --- | ---------------------------------------------------------------------- | ----------- | ------ |
| 1   | Nutzer können `users.wallet_address` überschreiben (live bestätigt)    | SEC-01      | A      |
| 2   | Alle SECURITY-DEFINER-RPCs sind für `anon` ausführbar (live bestätigt) | SEC-02      | A      |
| 3   | `confirm_paid_join` umgeht die On-Chain-Prüfung (live bestätigt)       | SEC-03      | A      |
| 4   | `settle-league` nutzt globales `Buffer`, Settlement scheitert immer    | ESC-01      | A/B    |
| 5   | Neue Phase-6-Migration sperrt Paid-Ersteller aus (Regression)          | GIT-03      | A      |
| 6   | Ein manipuliertes Liga-Ruleset legt das Scoring aller Ligen lahm       | SEC-05      | A      |
| 7   | Kein Produktions-Backend, kein Hosting, kein Scheduler                 | OPS-01…05   | A      |
| 8   | Keine aktuellen Spieldaten (Free-Plan nur bis Saison 2024)             | GAME-01     | A      |
| 9   | Kein Impressum, keine Datenschutzerklärung, keine Nutzungsbedingungen  | LEGAL-01…03 | A      |
| 10  | Code der Phasen 2–5 existiert nur lokal (19 Commits nie gepusht)       | GIT-01      | sofort |

---

## 2. Entscheidungen, die du treffen musst

Diese Punkte kann kein Review entscheiden. Zu jedem steht eine Empfehlung.

| ID   | Frage                                                          | Empfehlung                                                                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-01 | Was ist die erste öffentliche Version?                         | **Stufe A: Free-Beta ohne Einsatz.** Paid per Feature-Flag aus, serverseitig blockiert (nicht nur in der UI versteckt).                                                                                                                         |
| D-02 | Nur Wallet-Login (SIWS) oder zusätzlich E-Mail für Free-Ligen? | **SIWS-only für Stufe A** (entspricht dem Stack in CLAUDE.md, eine einzige Identität). Im Soft-Launch messen, wie viele beim Wallet-Schritt abbrechen. Ist die Quote schlecht, E-Mail-Login für Free-Ligen nachrüsten (Details in Abschnitt 7). |
| D-03 | Paid in Stufe B: Allowlist oder offen mit Test-USDC?           | **Allowlist** (Wallet-Liste in der DB, serverseitig geprüft), und erst wenn alle Gates „B" erledigt sind. Kein öffentlich beworbener Buy-in-Flow vor der Rechtsklärung.                                                                         |
| D-04 | Liga-Zeitraum: ganze Saison oder Spieltag von–bis?             | **Spieltag von–bis einführen, bevor Stufe B startet** (Claude und Codex einig). Heute wird erst nach Saisonende abgerechnet: Eine Paid-Liga aus dem Dezember zahlt im Juni aus.                                                                 |
| D-05 | Darf der Ersteller eine laufende Liga stornieren?              | **Nein.** Ersteller nur im Status „offen". Nach dem Lock storniert nur das System (zu wenige Teilnehmer, Datenfehler) oder ein Plattform-Admin.                                                                                                 |
| D-06 | Wer betreibt Prediq rechtlich (Person/Firma, Sitz)?            | Vor Stufe A klären; davon hängen Impressum, Haftung, Steuern und Verträge ab.                                                                                                                                                                   |
| D-07 | Geschäftsmodell? Heute: 0 % Gebühr, also keine Einnahmen.      | Für Stufe A egal. Vor Stufe C festlegen, weil jede Gebühr („Rake") die Glücksspiel-Einordnung verschärft. Alternativen: Sponsoring, Premium-Ligen, Firmen- und Vereins-Tippspiele (B2B).                                                        |
| D-08 | GitHub-Repo öffentlich lassen?                                 | **Auf privat stellen**, bevor die Phasen 2–5 gepusht werden. Das Repo ist aktuell PUBLIC, hat keine Lizenz und enthält nach dem Push die noch offenen Sicherheitslücken im Klartext.                                                            |
| D-09 | Echtgeld überhaupt anstreben?                                  | Erst nach dem Rechtsgutachten entscheiden (LEGAL-05). Realistisch ist auch ein dauerhaft kostenloses Modell mit gesponserten Preisen.                                                                                                           |
| D-10 | Welche Wettbewerbe zum Start?                                  | Bundesliga + 2. Bundesliga + Champions League reichen für DACH. Weniger Wettbewerbe bedeuten weniger API-Requests und weniger Lizenzfragen.                                                                                                     |

---

## 3. Offene Punkte nach Bereich

**Legende**

- **Gate:** `A` = Pflicht für die Free-Beta · `B` = Pflicht für den Paid-Pilot · `C` = Pflicht für Echtgeld · `+` = Verbesserung
- **Aufwand:** `S` ≤ 1 Tag · `M` 2–5 Tage · `L` > 1 Woche (Solo-Entwicklung mit KI-Unterstützung)
- **Status:** ✅ live bestätigt · 🔍 im Code bestätigt · ❓ Annahme oder im Cloud-Projekt zu prüfen
- **Quelle:** wer den Punkt gefunden hat (Claude, Codex oder beide)

### 3.1 Git, Branches und Doku (sofort)

**GIT-01 · Code der Phasen 2–5 sichern** · Gate: sofort · S · 🔍 · Claude

- `origin` kennt nur `main` (= Phase 0), `phase-0-foundation` und `phase-1-leagues`. Die 19 Commits
  der Phasen 2–5 existieren nur auf diesem Rechner.
- Lösung: zuerst D-08 entscheiden (Repo privat stellen), dann alle Branches und Tags pushen.
  Branch-Protection auf `main` aktivieren. Optional ein zweites privates Mirror-Backup (Codex-Vorschlag).

**GIT-02 · WIP sauber committen** · Gate: A · S · 🔍 · beide

- Elf geänderte Dateien, zwei neue Migrationen und `seed.sql` liegen uncommittet auf `phase-4-social-polish`.
- Lösung: neuen Branch `phase-6-launch-hardening` anlegen (CLAUDE.md: jede Phase ein eigener Branch).
  Vorher GIT-03 und FE-07 fixen, dann in thematische Commits aufteilen: Sync-Fehlerzustand,
  Wallet-Mismatch, Deno-Buffer-Ersatz, Seed.

**GIT-03 · Regression in `20261120000003_phase6_schedule_status.sql`** · Gate: A · S · 🔍 · Codex

- Die neue Migration ersetzt `league_binding_status` durch einen reinen Mitglieder-Check (`:20`)
  und macht damit den Fix aus `20261120000001_binding_status_creator.sql` rückgängig: Ersteller
  **oder** Mitglied. Paid-Ersteller haben im Draft absichtlich noch keine Mitgliedschaft und
  bekommen nach dem nächsten `db reset` wieder `not_member`.
- Live noch nicht aktiv: Die lokale DB hat den Creator-Check, die Migration ist untracked und noch nicht angewendet.
- Lösung: den Creator-or-member-Guard aus `…0001` übernehmen und nur `last_error` ergänzen.

**GIT-04 · Phasen-Branches nach `main` bringen** · Gate: A · S · 🔍 · beide

- `main` steht auf Phase 0. Die Historie ist linear, deshalb geht das per PR
  `phase-6-launch-hardening → main` (oder Fast-Forward). Danach Tag `v0.6.0-devnet`.

**GIT-05 · Doku synchronisieren** · Gate: A · S · 🔍 · beide

- `HANDOVER-PHASE5.md` meldet noch „Cosign scheitert mit 400". Die Ursache war das globale `Buffer`,
  das in der Edge Runtime fehlt (`Transaction.from(Buffer.from(...))` landet im Catch und liefert
  `undecodable_tx`). Im WIP ist das gefixt.
- `CLAUDE.md` nennt im Status nur die Phasen 0–4, `README.md` die Phasen 2–4 als offen.
- `DECISIONS.md` (Phase 3, Punkt 8) sagt, das `target/deploy`-Keypair sei committet. Tatsächlich
  ist `packages/contracts/target/` gitignored (siehe ESC-07).
- Lösung: einmal gerade ziehen. Danach ist **dieser Plan** die Single Source für den Launch-Status.

### 3.2 Sicherheit — Datenbank (RLS, RPCs, Grants)

> Das Projekt-Prinzip „Writes nur über SECURITY-DEFINER-RPCs" ist richtig, aber die Grants
> unterlaufen es: `core_schema.sql:228` gibt `authenticated` INSERT/UPDATE/DELETE auf **alle**
> Tabellen, und Postgres gibt jeder Funktion standardmäßig EXECUTE an `PUBLIC`.
> **Alle SEC-Punkte gehören in eine einzige Hardening-Migration** (siehe Abschnitt 4, Sprint 1).

**SEC-01 · Nutzer können `users.wallet_address` überschreiben** · Gate: A · S · ✅ · Claude

- Fundstelle: Policy `users_update_self` (`core_schema.sql:150`) plus Tabellen-Grant (`:228`).
  Kein Spalten-Grant, kein Trigger.
- Live-Test: `UPDATE public.users SET wallet_address = '1111…2'` als Rolle `authenticated` → `UPDATE 1`.
- Auswirkung: `resolveUser()` (`supabase/functions/_shared/user-auth.ts`) liest die Wallet aus
  genau dieser Zeile, und alle Paid-Functions vertrauen ihr. `get_settlement_winners` liefert
  daraus die Gewinner-Pubkeys. Ein Spieler in den Top-N kann seine Adresse auf eine ohne
  Member-PDA ändern, dann scheitert `settle_league` für die ganze Liga. Gleichzeitig umgeht er
  die Username-Validierung von `update_username`.
- Lösung: Policy droppen, `UPDATE` auf `users` für `authenticated` entziehen. Username nur noch
  über `update_username`. Zusätzlich ein Trigger, der Änderungen an `wallet_address` außerhalb
  von `service_role` ablehnt (Defense in Depth).

**SEC-02 · Alle 23 SECURITY-DEFINER-Funktionen sind für `anon` ausführbar** · Gate: A · S · ✅ · Codex + Claude

- Live geprüft mit `has_function_privilege('anon', …)`: alle `true`, weil `PUBLIC` standardmäßig
  EXECUTE hat und nie entzogen wurde.
- Konkret ausnutzbar: `get_settlement_winners` hat keinen `auth.uid()`-Check. Anonym aufgerufen
  (live bestätigt) liefert es Wallet-Adressen und Punkte jeder Liga.
  `get_user_stats` ist bewusst an `anon` vergeben (`user_stats.sql:294`) und liefert Statistiken
  zu jeder bekannten User-ID.
- Lösung: `revoke execute on all functions in schema public from public, anon`, danach explizite
  Grants pro Funktion. `anon` behält nur `get_league_preview`. Außerdem
  `alter default privileges … revoke execute on functions from public, anon`, damit künftige
  Funktionen standardmäßig geschlossen sind.

**SEC-03 · `confirm_paid_join` umgeht die On-Chain-Verifikation** · Gate: A · S · ✅ · Claude

- `pool_escrow.sql:104`, Grant an `authenticated` (`:304`). Die Funktion prüft nur das Format der
  Signatur. `verify-paid-join` prüft die Member-PDA zwar korrekt, ruft danach aber eine RPC auf,
  die jeder Client auch direkt aufrufen kann.
- Auswirkung: genau die Fake-Member-Klasse aus `learnings.md`, Phase 3. Ein Mitglied ohne
  Zahlung landet im Scoring. Rutscht es in die Top-N, scheitert `settle_league` für alle.
- Lösung: `confirm_paid_join` für `public`, `anon` und `authenticated` entziehen. Neue interne RPC
  `record_verified_paid_join(p_league_id, p_user_id, p_tx)`, nur für `service_role`. `verify-paid-join`
  ruft sie nach der PDA-Prüfung mit `ctx.user.id` auf. Der FOR-UPDATE-Lock gegen das Member-Limit bleibt.

**SEC-04 · `update_paid_league_state` erlaubt Statuswechsel ohne Chain** · Gate: A · S · 🔍 · Claude

- `pool_escrow.sql:222`: Der Ersteller kann mit einer erfundenen, nur formal gültigen Signatur
  den DB-Status auf `cancelled` oder `live` setzen. Die Chain bleibt unverändert.
- Auswirkung: DB und Chain laufen auseinander. Die Mitglieder sehen „storniert", der Refund
  scheitert on-chain, und `settle-league` bricht mit „already cancelled" ab.
- Lösung: nur `service_role`. Aufgerufen wird sie ausschließlich aus `league-lifecycle` nach
  bestätigter Transaktion.

**SEC-05 · Direkter Liga-Insert ohne Validierung, globaler Scoring-DoS** · Gate: A · M · 🔍 · Claude

- `leagues_insert` (`core_schema.sql:162`) prüft nur `creator_id = auth.uid()`. Per REST lässt
  sich deshalb jedes Feld setzen: `status`, `payout_splits`, `is_public` mit beliebigem Namen und
  `scoring_ruleset` als beliebiges JSON. Nur Länge und `buy_in ≥ 0` sind als Constraints abgesichert.
- `score-leagues/index.ts:60` parst das Ruleset mit `weightsSchema.parse()` **außerhalb** des
  Try/Catch pro Liga. Eine einzige Liga mit kaputtem Ruleset lässt den Scoring-Lauf für **alle**
  Ligen abbrechen.
- Lösung: Liga-Erstellung als RPC `create_league(...)` mit serverseitiger Validierung, die
  INSERT-Policy fällt weg. Zusätzlich CHECK-Constraints oder ein Trigger für Ruleset und Splits
  (Struktur und Wertebereich), und in `score-leagues` `safeParse` pro Liga.

**SEC-06 · `record_claim` akzeptiert erfundene Signaturen** · Gate: B · S · 🔍 · Claude

- Betrifft nur die eigene Zeile, also nur die Anzeige. Trotzdem: Die DB zeigt dann „abgeholt",
  obwohl on-chain nichts passiert ist.
- Lösung: in einer Edge Function prüfen, ob `member.claimed` on-chain gesetzt ist, bevor die
  DB-Zeile geschrieben wird.

**SEC-07 · `confirm_league_created` glaubt dem Client** · Gate: B · M · 🔍 · Codex

- `paid_lifecycle.sql:105`: Die Funktion prüft nur das Format von Adresse und Signatur. Eine
  Paid-Liga kann so in der DB „offen" sein, obwohl es kein Escrow gibt (Ghost-Liga, ggf. öffentlich
  in „Entdecken").
- Lösung: eine Edge Function liest die League-PDA on-chain und vergleicht `authority`, `creator`,
  `mint`, `buy_in`, `max_members`, `splits` und `league_id` mit der DB. Erst dann öffnet sie die Liga.
- Reihenfolge: Den Grant schon in Sprint 1 entziehen (Paid ist in Stufe A ohnehin aus), die
  prüfende Function in Track B bauen.

**SEC-08 · Reveal-RLS hängt am Kickoff-Zeitpunkt** · Gate: B · M · 🔍 · beide (seit Phase 2 offen)

- `predictions_select` (`core_schema.sql:182`) gibt fremde Tipps frei, sobald `kickoff_at < now()`.
  Wird ein Spiel nach dem Anpfiff verschoben, öffnet es sich wieder zum Tippen, während die
  fremden Tipps schon sichtbar waren.
- Lösung: Reveal und Tipp-Lock an denselben serverseitigen Zustand koppeln. Einmal sichtbar heißt
  gesperrt (z. B. `fixtures.locked_at`, das nie zurückgesetzt wird). Mit Tests für verschobene und
  abgesagte Spiele.

**SEC-09 · Supabase-Auth im Cloud-Projekt härten** · Gate: A · S · ❓ · Claude

- Lokal ist `enable_signup = true` für E-Mail/Passwort. In der Cloud kann sich so jeder per
  `auth.signUp()` einen JWT ohne Wallet holen.
- Lösung: im Cloud-Projekt öffentliche Signups und alle ungenutzten Provider abschalten.
  `siws-verify` legt Nutzer über die Admin-API an, das funktioniert weiter. `site_url` und die
  Redirect-URLs auf die echte Domain setzen.

**SEC-11 · Tabellen-Grants pro Tabelle statt global** · Gate: A · S · 🔍 · Codex + Claude

- `core_schema.sql:228` gibt `authenticated` INSERT/UPDATE/DELETE auf alle Tabellen. Heute bremst
  nur RLS, und jede künftige Policy, die zu weit gerät, ist sofort ausnutzbar.
- Lösung: global entziehen und pro Tabelle nur das freigeben, was eine Policy wirklich braucht.
  Nach SEC-01, SEC-05 und `mark_notification_read` ist das praktisch nur noch SELECT.

**SEC-10 · Datenminimierung bei `users_select`** · Gate: + · S · 🔍 · Claude

- Jeder eingeloggte Nutzer kann alle Wallet-Adressen und Usernames lesen
  (`core_schema.sql:148`, `using (true)`).
- Lösung: auf Mitglieder gemeinsamer Ligen beschränken oder über eine View nur die nötigen Felder freigeben.

### 3.3 Sicherheit — Edge Functions und Auth

**API-01 · SIWS-Domain fail-open** · Gate: A · S · 🔍 · beide

- `siws-verify/index.ts:43`: Ist `SITE_DOMAIN` nicht gesetzt, wird **jede** Domain akzeptiert.
  `uri` wird nur syntaktisch geprüft, `chainId` akzeptiert immer auch `solana:mainnet` (`:23`).
- Lösung: Fehlt `SITE_DOMAIN`, antwortet die Function mit 500 (fail-closed). Zusätzlich die
  Origin von `uri` exakt prüfen und `chainId` gegen den konfigurierten Cluster prüfen.

**API-02 · CORS-Default `*`** · Gate: A · S · 🔍 · beide

- `_shared/cors.ts:2`: Ohne `ALLOWED_ORIGIN` gilt `*`.
- Lösung: fail-closed, mit einer Liste erlaubter Origins (Produktion + Staging + Preview).

**API-03 · Kein Rate-Limit, keine Nonce-Bereinigung** · Gate: A · M · 🔍 · beide

- `siws-nonce` schreibt unbegrenzt Zeilen in `auth_nonces`, abgelaufene werden nie gelöscht. Auch
  `cosign-create-league`, `request-league-sync` und `verify-paid-join` haben kein Limit.
- Lösung: einfache Rate-Limit-Tabelle pro IP und Wallet (oder Cloudflare-Regel davor), dazu ein
  `pg_cron`-Cleanup für Nonces, alte Benachrichtigungen und verwaiste Drafts.

**API-04 · Rohe Fehlertexte in Antworten und UI** · Gate: A · S · 🔍 · Codex

- `request-league-sync` gibt `detail: body` zurück, `settle-league` gibt `detail: message` zurück,
  und `MatchdayView.vue:239-242` zeigt `last_error` 1:1 an.
- Lösung: intern loggen. Nach außen gehen nur stabile Codes und deutsche Copy, optional mit Support-ID.

**API-05 · Wallet-Wechsel global behandeln** · Gate: A · S · 🔍 · Codex + Claude

- `stores/wallet.ts:46-59`: `bind()` registriert bei jedem Connect neue Listener (doppelte
  Handler). Wechselt jemand in Phantom das Konto, bleibt die Supabase-Session beim alten Konto.
  Das WIP fängt das nur im Paid-Join ab.
- Lösung: Listener einmal pro Adapter registrieren. Bei Kontowechsel global abmelden oder neu
  anmelden (ein Composable statt Einzelfix).

### 3.4 On-Chain und Escrow (Paid-Flow)

**ESC-01 · `settle-league` nutzt globales `Buffer`, jedes Settlement scheitert** · Gate: A/B · S · 🔍 · Claude

- `settle-league/index.ts:136` (Cancel-Fallback) und `:209` (Settle) nutzen `Buffer.from(...)`.
  Deno 2 kennt im User-Code kein globales `Buffer`. Das ist genau der Fehler, der den Cosign-400
  verursacht hat und im WIP für `cosign-create-league` und `league-lifecycle` bereits gefixt ist.
- Auswirkung: Die Liga wird auf `settling` gesetzt, danach wirft der Tx-Build eine Exception, und
  die Liga bleibt hängen. Der Devnet-Smoke-Test hat das nicht gefunden, weil er unter Node läuft,
  nicht in der Edge Runtime.
- Lösung: `Uint8Array.from(...)` verwenden und `deno check` in die CI aufnehmen (TEST-02). Damit
  wird diese Fehlerklasse künftig automatisch gefunden.

**ESC-02 · Mint wird beim Co-Sign nicht geprüft** · Gate: B · S · 🔍 · beide

- `cosign-create-league/index.ts:154-158` prüft PDA, Creator, Authority und Fee-Payer, aber nicht
  `keys[2]` (Mint). Das Programm akzeptiert jeden SPL-Mint (`lib.rs:464`).
- Auswirkung: Die Plattform signiert eine Liga in einem wertlosen Fantasie-Token mit, und die UI
  zeigt sie als USDC-Pool an.
- Lösung: `keys[2] == USDC_MINT` (Server-Env) erzwingen, dazu Vault-PDA und Token-Program prüfen.
  Für Mainnet den Mint zusätzlich im Programm als Konstante festlegen.

**ESC-03 · Ersteller kann eine laufende Liga stornieren (Rage-Cancel)** · Gate: B · S · 🔍 · Claude

- `league-lifecycle/index.ts:88-91` erlaubt `cancel` auch im Zustand `Locked`. Liegt der Ersteller
  kurz vor Schluss hinten, storniert er, und alle bekommen ihren Einsatz zurück.
- Lösung für B: siehe D-05. `league-lifecycle` erlaubt dem Ersteller nur Cancel aus `Open`. Das
  reicht, weil nur die Edge Function den Authority-Key hält.
- Lösung für C: zusätzlich im Programm absichern. `cancel_league` aus `Locked` nur nach einem
  objektiven Timeout, damit auch eine kompromittierte Authority nicht beliebig storniert. Das braucht
  eine Programmänderung und gehört ins Audit.

**ESC-04 · Kein Auto-Lock, kein Auto-Settle, kein Auto-Cancel** · Gate: B · M · 🔍 · Claude

- Gesperrt wird nur manuell durch den Ersteller, abgerechnet nur über `request-settle` (Dev-Pfad)
  oder per Secret. Vergisst der Ersteller den Lock, ist die Liga **nie** abrechenbar, denn
  `settle_league` verlangt `Locked`.
- Minimal-Fix (Codex-Vorschlag): `settle-league` lockt selbst mit der Authority, wenn die
  `join_deadline` vorbei ist und die Liga noch `Open` ist, und rechnet dann weiter ab.
- Zusätzlich Cron-Jobs (OPS-04) für:
  - Lock zur `join_deadline`, damit die UI pünktlich „läuft" zeigt
  - Settle, sobald der Liga-Zeitraum final ist
  - Cancel bei zu wenigen Mitgliedern
  - Alarm bei Ligen, die länger als 1 h in `settling` stehen

**ESC-05 · Settlement auf möglicherweise veralteten Scores** · Gate: B · M · 🔍 · Codex

- `settle-league` liest `scores`, ohne vorher sicherzustellen, dass der letzte Scoring-Lauf nach
  dem letzten finalen Ergebnis kam.
- Lösung: unmittelbar vor dem Ranking einen idempotenten Score-Rebuild für diese Liga ausführen
  und Settlement pro Liga serialisieren (Advisory Lock).

**ESC-06 · Parallele Settlement- und Lifecycle-Requests** · Gate: B · M · 🔍 · Codex

- Zwei Aufrufe können beide `locked` lesen und beide senden. Die Chain schützt das Geld, aber die
  API antwortet inkonsistent, und der DB-Fehler im Cancel-Fallback wird ignoriert
  (`settle-league:140-143`).
- Lösung: `pg_advisory_xact_lock` pro Liga, `settling` mit Lease/Timeout, nach Fehlern den
  Chain-State neu lesen.

**ESC-07 · Upgrade-Authority und Program-Keypair** · Gate: B (Backup) / C (Multisig) · M · ✅ · Claude + Codex

- `solana program show` liefert: Programm upgradeable, Authority `42dwkQaC…` (lokaler Hot-Key).
  `packages/contracts/target/` ist gitignored, Program-Keypair und Authority liegen also nur auf
  diesem Rechner.
- Die Solana-CLI zeigt standardmäßig auf **mainnet-beta**. Ein Skript ohne `--url` landet im Mainnet.
- Lösung:
  - sofort verschlüsseltes Backup beider Keypairs anlegen (Passwortmanager)
  - CLI-Default auf Devnet stellen
  - für Mainnet: Upgrade-Authority auf ein Squads-Multisig, Verified Build (`solana-verify`),
    nach dem Audit ggf. immutable

**ESC-08 · Settlement-Authority ist ein einzelner Hot-Key** · Gate: C · L · 🔍 · beide

- Die Authority bestimmt die Gewinner und darf locken, abrechnen und stornieren. Für Devnet ist ein
  Supabase-Secret okay.
- Lösung für Mainnet: KMS/HSM-Signatur, getrennte Keys pro Rolle, Alarm bei jeder
  Authority-Transaktion und ein Rotationskonzept. Achtung: Die Authority ist pro Liga gespeichert,
  eine Rotation braucht also eine Programmänderung.

**ESC-09 · DB↔Chain-Reconciliation-Job** · Gate: B · L · 🔍 · Codex

- Es fehlt ein periodischer Abgleich. Fälle:
  - Draft ohne Chain
  - Chain ohne DB
  - Chain settled, DB settling
  - Member-PDA ohne DB-Mitglied
  - DB „claimed", aber Chain nicht
- Lösung: Cron-Job plus Admin-Ansicht, die Abweichungen meldet. Korrigiert wird manuell.

**ESC-10 · Paid-Join-Tx vollständig verifizieren** · Gate: C · M · 🔍 · Codex

- Die Member-PDA ist der richtige harte Gate (ist umgesetzt). Die gespeicherte `tx_signature` ist
  aber ungeprüft und taugt deshalb nicht als Audit-Nachweis.
- Lösung: `getTransaction` prüfen (Erfolg, Programm, Betrag) oder das Feld ausdrücklich als
  „nicht verifiziert" behandeln.

**ESC-11 · Externes Audit des Anchor-Programms** · Gate: C · L · 🔍 · beide

- Laut README ist das Programm unaudited.
- Zusätzliche Prüfpunkte:
  - beliebiger Mint
  - maximale Länge von `payout_splits`
  - Token-2022-Kompatibilität
  - Commitment `confirmed` vs. `finalized`
  - Rent und Account-Close (heute fehlt eine Close-Instruktion)

### 3.5 Spielbetrieb: Daten, Scheduler, Scoring

**GAME-01 · Aktuelle Saison und bezahlter API-Plan** · Gate: A · S · 🔍 · beide

- Alle Wettbewerbe stehen auf Saison `2024` (`competitions.sql:27-35`), weil der Free-Plan nur
  2022–2024 liefert. Heute läuft die Saison 2026/27.
- Lösung: API-Football-Plan buchen (ca. 19–39 USD/Monat, Preise prüfen) und den Katalog auf die
  laufende Saison umstellen (`season_api`, `season_label`). Die Quota überwachen.

**GAME-02 · Nutzungsbedingungen von API-Football prüfen** · Gate: A · S · ❓ · Codex

- Laut Codex schränken die Terms den Einsatz für Betting- und Fantasy-Plattformen ein.
- Lösung: vor dem Kauf schriftlich klären, ob ein Tippspiel (kostenlos, später ggf. mit Einsatz)
  erlaubt ist. Alternativen: Sportmonks, football-data.org, OpenLigaDB (Bundesliga, kostenlos).

**GAME-03 · Liga-Zeitraum (Spieltag von–bis)** · Gate: B · M · 🔍 · beide

- Heute blockiert `settle-league:156-165` das Settlement, solange **irgendein** Spiel der Saison
  offen ist (siehe D-04).
- Lösung:
  - `leagues.matchday_from/to` (oder eine Fixture-Menge) einführen
  - Scoring, Settlement-Guard und Dashboard daran ausrichten
  - in der UI erklären („Abrechnung nach dem 17. Spieltag")

**GAME-04 · Spielplan-Ladezustände fertigstellen** · Gate: A · S · 🔍 · beide

- Das WIP bringt Fehler- und Retry-Zustände. Offen ist die Akzeptanz aus `phase6-plan.md`: Eine
  neue Liga zeigt nach dem Sync mindestens einen Spieltag, und der Zustand bleibt nach einem Reload stabil.

**GAME-05 · Verschobene, abgesagte und laufende Spiele** · Gate: A · M · 🔍 · beide

- Verhalten mit echten API-Daten testen. Gewertet wird nur `finished` mit Vollzeit-Ergebnis.
  Verlegungen dürfen keine Tipps nachträglich öffnen (SEC-08).

**GAME-06 · Draft-Ligen aufräumen** · Gate: A · S · 🔍 · Codex + Phase-6-Plan

- Jeder abgebrochene Paid-Create hinterlässt einen Draft.
- Lösung: Drafts nach 24 h per Cron löschen.

### 3.6 Infrastruktur und Betrieb

**OPS-01 · Supabase-Cloud-Projekte (Staging + Produktion)** · Gate: A · M · 🔍 · beide

- Es ist kein Cloud-Projekt verlinkt (`supabase/.temp` hat keinen Project-Ref).
- Lösung:
  - zwei Projekte in Region **EU (Frankfurt)** anlegen
  - Pro-Plan: Free-Projekte pausieren nach 7 Tagen Inaktivität und haben keine Backups
  - `supabase db push`, Functions deployen, Secrets setzen
  - den Deploy-Ablauf als Runbook dokumentieren

**OPS-02 · Hosting auf Cloudflare Pages** · Gate: A · M · 🔍 · beide

- Es gibt noch kein Pages-Projekt. Einzurichten:
  - Build-Command und Env-Variablen pro Umgebung
  - Preview-Deploys pro Branch
  - SPA-Fallback (Pages-Default ohne `404.html`)
  - `apps/web/public/_headers` mit CSP, `frame-ancestors 'none'` (Clickjacking ist bei
    Wallet-dApps ein reales Risiko), HSTS, Referrer-Policy und Permissions-Policy
- `VITE_DEV_LIFECYCLE` muss in Produktion leer sein.

**OPS-03 · Domain, DNS, E-Mail** · Gate: A · S · ❓

- Domain registrieren, `SITE_DOMAIN` und `ALLOWED_ORIGIN` darauf setzen, ein Support-Postfach
  anlegen (Pflicht fürs Impressum).

**OPS-04 · Scheduler (pg_cron + pg_net)** · Gate: A (Sync/Scoring) / B (Lifecycle) · M · 🔍 · beide (seit Phase 2 offen)

- Heute gibt es keinen einzigen Cron-Job. Als versionierte Migration anlegen:

| Job                                          | Takt                                     | Gate |
| -------------------------------------------- | ---------------------------------------- | ---- |
| `sync-fixtures` (schedule)                   | alle 12 h                                | A    |
| `sync-fixtures` (results)                    | alle 5–10 min (Function drosselt selbst) | A    |
| `score-leagues`                              | nach jedem Results-Sync                  | A    |
| Cleanup (Nonces, Drafts, alte Notifications) | täglich                                  | A    |
| Auto-Lock zur `join_deadline`                | alle 5 min                               | B    |
| Auto-Settle / Auto-Cancel                    | stündlich                                | B    |
| Reconciliation                               | stündlich                                | B    |

**OPS-05 · Solana-RPC-Anbieter** · Gate: A (wenn Paid sichtbar) / B · S · 🔍 · beide

- Der öffentliche Devnet-RPC liefert bei Last `429`.
- Lösung: Anbieter wie Helius, Triton oder QuickNode nutzen. Browser- und Server-Key trennen, den
  Browser-Key auf die Domain beschränken. Timeout, Retry und Fallback einbauen.

**OPS-06 · Monitoring und Alerting** · Gate: A · M · 🔍 · beide

- Fehler-Tracking (z. B. Sentry, EU-Region) für Web und Edge Functions, dazu ein Uptime-Check.
- Alarme bei:
  - wiederholtem Sync-Fehler (`competition_syncs.last_error`)
  - API-Quota > 80 %
  - RPC-Fehlern
  - Ligen, die in `settling` hängen
  - Authority-Transaktionen

**OPS-07 · Backups und Notfall-Runbook** · Gate: A · S · ❓ · Codex

- Tägliche Backups (Pro), Restore einmal testen.
- Runbook für: Settlement hängt, Sync tot, Key kompromittiert, falsches Ergebnis gewertet.

**OPS-08 · Admin- und Support-Werkzeuge** · Gate: A (minimal) / B · M · 🔍 · Claude

- Benötigt werden Nutzer- und Liga-Suche, ein Sync-Neustart, das Ausblenden gemeldeter Ligen
  (LEGAL-04) und für B eine manuelle Stornierung durch einen Plattform-Admin.
- Für den Anfang reichen SQL-Snippets im Runbook plus Supabase Studio.

**OPS-09 · Fonts selbst hosten, Logos cachen** · Gate: A · S · 🔍 · Claude

- `index.html:13-17` lädt Clash Display und Switzer von `api.fontshare.com`. Das überträgt die IP
  der Besucher an Dritte (Abmahnrisiko wie bei Google Fonts) und kostet Performance.
- Logos werden direkt von `media.api-sports.io` geladen (Hotlinking, ebenfalls IP-Übertragung).
- Lösung: Fonts als Dateien ausliefern. Logos in Supabase Storage spiegeln oder vorerst durch
  Text-Badges ersetzen (siehe auch LEGAL-07).

### 3.7 Tests und CI

**TEST-01 · Datenbank-Tests für RLS und RPCs (pgTAP)** · Gate: A · M · 🔍 · beide

- Es gibt null DB-Tests. `supabase test db` mit den Angriffsfällen aus SEC-01 bis SEC-05 hätte
  alle diese Funde automatisch gefangen.
- Lösung: pgTAP-Suite in die CI aufnehmen (`supabase start` + `db reset` + `test db`).

**TEST-02 · Edge Functions in der CI** · Gate: A · S · 🔍 · Claude + Codex

- Ein `deno check` und `deno lint` über `supabase/functions/**` hätte ESC-01 und den Cosign-400
  vor dem Commit gefunden. Unit-Tests für die Validatoren (Cosign, SIWS) kommen dazu.

**TEST-03 · Anchor-Tests in der CI** · Gate: B · M · 🔍 · Codex

- Die Scripts `test` und `build` im Contracts-Paket sind No-ops, die 20 Angriffstests laufen nur lokal.
- Lösung: eigener CI-Job mit gepinnter Toolchain (Rust 1.78, Anchor 0.30.1), nur bei Änderungen
  in `packages/contracts/**`.

**TEST-04 · CI-Node-Version** · Gate: A · S · 🔍 · Codex

- `ci.yml:23` nutzt Node 20, `package.json:8` verlangt `>=22`. Auf 22 angleichen.

**TEST-05 · Browser-E2E (Playwright)** · Gate: A (Free-Flow) / B (Paid-Flow) · L · 🔍 · beide

- Für A reicht der Free-Flow: Login, Liga erstellen, Beitritt per Link, Tipp speichern, Lock nach
  Kickoff, Ergebnis, Rangliste.
- Für B zusätzlich: Test-Wallet-Adapter auf Keypair-Basis und alle Fälle aus `phase6-plan.md` §4
  (zwei Wallets, Lock, Settle, Claim, Cancel, Refund, Wallet-Wechsel).

**TEST-06 · Unit-Tests der Web-App** · Gate: + · M · 🔍 · Claude

- `apps/web` hat 0 Tests (`--passWithNoTests`).
- Lösung: zuerst die riskanten Teile testen: `useAutoSaveTip`, `useCountdown`, die Encoder in
  `lib/pool.ts` gegen die IDL und `classifyTxError`.

**TEST-07 · Mobile-Geräte-Test** · Gate: A · M · ❓ · beide

- Getestet werden müssen iOS Safari, Android Chrome, der In-App-Browser von Phantom und Solflare
  und der Rücksprung aus der Wallet-App (siehe FE-04).

**TEST-08 · Last und Grenzen** · Gate: B · S · ❓ · Claude

- Realtime-Verbindungen (Pro-Plan-Limit), Laufzeit von `score-leagues` mit vielen Ligen (alle
  Ligen in einem Aufruf, Function-Timeout) und das API-Quota-Verhalten.

### 3.8 Frontend, UX und Produkt

**FE-01 · Landingpage für Besucher** · Gate: A · M · 🔍 · Claude

- `/` zeigt heute direkt das Dashboard mit Onboarding-Checkliste („Wallet verbinden").
- Lösung: eine Seite für Besucher. Inhalt: was Prediq ist, wie es funktioniert (drei Schritte) und
  ein Aufruf zum Start. Eingeloggte Nutzer landen weiter im Dashboard.

**FE-02 · Router-Guards, 404, Zugriff verweigert** · Gate: A · S · 🔍 · Codex + Claude

- `router/index.ts` hat keinen `beforeEach` und keine Catch-all-Route. `/ligen/:id` lässt sich
  ohne Login öffnen und läuft dann in RLS-Fehler.
- Lösung: Guards plus klare Zustände für „Bitte anmelden", „Kein Zugriff" und „Seite nicht gefunden".

**FE-03 · Onboarding ohne Krypto-Vorwissen** · Gate: A · M · 🔍 · beide

- Erklärt werden müssen: was eine Wallet ist, warum man signiert (kostet nichts) und was Test-USDC
  ist. Abhängig von D-02.

**FE-04 · Mobile Wallets** · Gate: A · M · 🔍 · Claude + Codex

- Es gibt nur die Phantom- und Solflare-Adapter. In iOS Safari ohne Extension klappt kein Connect.
  Gerade Fußballfans tippen meist am Handy.
- Lösung:
  - Button „In Phantom öffnen" mit Deep-Link `https://phantom.app/ul/browse/<url>`, analog für Solflare
  - Mobile Wallet Adapter für Android
  - Wallet-Standard-Erkennung (Backpack usw.)

**FE-05 · Copy ohne Krypto-Jargon** · Gate: A · S · 🔍 · beide

- Der Seitentitel lautet „Preispool on-chain" (`index.html:7`), dazu kommen „Devnet",
  „Settle" und technische Fehlercodes. CLAUDE.md verlangt: kein Krypto-Jargon in der UI.
- Lösung: Copy-Review aller sichtbaren Texte.

**FE-06 · Rechtsseiten und Footer** · Gate: A · S · 🔍 · beide

- Es gibt kein Impressum, keine Datenschutzerklärung und keine Nutzungsbedingungen, auch keine Route
  dafür. Inhalte siehe LEGAL-01 bis LEGAL-03.

**FE-07 · Interne Fehlermeldungen ausblenden** · Gate: A · S · 🔍 · Codex

- Das WIP zeigt `last_error` und `error.message` roh an (`MatchdayView.vue:171-183`, `:238-243`).
  Das vor dem Commit ändern (siehe API-04).

**FE-08 · Spielregeln, FAQ, Kontakt** · Gate: A · S · 🔍 · Claude

- Zu erklären: Punktesystem (4/3/2, Remis-Sonderfall), Tiebreaker, was bei Verlegung passiert und
  wann ausgezahlt wird.

**FE-09 · Konto löschen, Liga verlassen, Datenexport** · Gate: A · M · 🔍 · Claude

- Nichts davon existiert. Löschen und Export sind Pflicht nach DSGVO (Art. 17 und 20).
- Liga verlassen nur bei Free-Ligen. Bei Paid ist es bewusst ausgeschlossen (DECISIONS.md, Phase 3);
  das muss in der UI erklärt werden.
- Lösung: RPC zum Löschen mit Anonymisierung. Bei Paid-Ligen erst nach Abschluss oder Claim.
  On-chain-Daten lassen sich nicht löschen, darüber muss die Datenschutzerklärung informieren.

**FE-10 · Vorschau für Einladungslinks (OpenGraph)** · Gate: A · S · 🔍 · Claude

- Eine geteilte `/join/:code`-URL zeigt in WhatsApp keine Vorschau. Das ist der wichtigste
  Wachstumskanal eines Tippspiels.
- Lösung: eine Cloudflare Pages Function setzt für `/join/*` Liganame und Teilnehmerzahl als
  OG-Tags (HTMLRewriter). Dazu ein statisches OG-Bild und eine Meta-Description.

**FE-11 · Tipp-Erinnerungen** · Gate: + (wichtig für Bindung) · M · 🔍 · Claude

- Kicktipp lebt von „Du hast für Spieltag 14 noch nicht getippt". Heute gibt es nur In-App-Hinweise.
- Lösung: Web-Push (PWA) oder E-Mail. E-Mail setzt D-02 voraus.

**FE-12 · Barrierefreiheit** · Gate: A (Basis) / + · M · ❓ · Codex

- Zu prüfen: Fokusfalle und Fokus-Rückgabe in Sheets, Tastaturbedienung, Kontrast,
  Screenreader-Ansage beim Auto-Save, Touch-Ziele bei 390 px.
- Ziel ist WCAG 2.1 AA. Das BFSG greift für Kleinstunternehmen voraus­sichtlich nicht, gilt aber
  als guter Maßstab.

**FE-13 · SEO, Manifest, Favicons** · Gate: A (Basis) · S · 🔍 · beide

- Benötigt werden: Description, Canonical, `robots.txt`, Favicon-Set mit Apple-Touch-Icon und ein
  Web-App-Manifest.

**FE-14 · Datensparsame Analytics** · Gate: + · S · ❓ · Claude

- Cookieless (Cloudflare Web Analytics oder Plausible) braucht keinen Consent-Banner.

**FE-15 · Screenshot-Review laut CLAUDE.md** · Gate: A · S · 🔍

- Für jeden neuen Screen: Screenshots bei 1440 px und 390 px, Self-Review und eine Iteration.

### 3.9 Recht und Compliance

> Kein Rechtsrat. Die folgenden Punkte sind Arbeitshypothesen von Claude und Codex und müssen
> von einer Fachanwältin oder einem Fachanwalt (IT-Recht bzw. Glücksspielrecht) geprüft werden.

**LEGAL-01 · Impressum** · Gate: A · S

- DE: § 5 DDG (ersetzt seit Mai 2024 das TMG). AT: § 5 ECG und § 25 MedienG. Setzt D-06 voraus.

**LEGAL-02 · Datenschutzerklärung und AV-Verträge** · Gate: A · M

- Wallet-Adressen sind pseudonyme personenbezogene Daten. Aufzuführen sind:
  - Supabase (AVV, Region EU), Cloudflare, RPC-Anbieter, Sentry
  - ggf. API-Football (nur serverseitig), die Fonts entfallen nach OPS-09
- Außerdem: Speicherdauer, Löschkonzept (FE-09) und der Hinweis, dass On-chain-Daten öffentlich
  und unveränderlich sind.
- Kein Cookie-Banner nötig, solange nur technisch notwendiger Speicher (Session) und cookieless
  Analytics laufen (§ 25 Abs. 2 TDDDG).

**LEGAL-03 · Nutzungsbedingungen und Spielregeln** · Gate: A · M

- Zu regeln:
  - Vertragspartner und Leistungsbeschreibung
  - Hinweis „Testphase, kein echtes Geld"
  - Haftung und Verfügbarkeit
  - Regeln für Inhalte (Liganamen, Usernames) und Sperrung
  - Mindestalter
  - für B: Bedingungen für den Test-USDC-Pilot

**LEGAL-04 · DSA: Meldeweg für Inhalte** · Gate: A · S

- Öffentliche Ligen, Liganamen und Usernames sind nutzergenerierte Inhalte. Hosting-Dienste
  brauchen ein Melde- und Abhilfeverfahren (Art. 16 DSA) und eine Kontaktstelle (Art. 11/12).
- Lösung: Button „Liga melden", eine Moderations-Queue (vorerst E-Mail plus Admin-SQL) und die
  Möglichkeit, eine Liga auszublenden.

**LEGAL-05 · Glücksspielrecht für bezahlte Ligen** · Gate: C (Gutachten **jetzt** anfragen) · L

- Arbeitshypothese: Ein Einsatz gegen Gewinnchance auf künftige Sportereignisse ist nach
  § 3 Abs. 1 GlüStV 2021 Glücksspiel und braucht eine Erlaubnis (§ 4 GlüStV, Behörde: GGL).
  Unerlaubtes Veranstalten ist strafbar (§ 284 StGB).
- Österreich: GSpG, Sportwetten nach den Landes-Wettengesetzen.
- Daran ändert sich nichts dadurch, dass die Plattform keine Gebühr nimmt oder die Gelder
  on-chain liegen.
- Für Stufe B mit wertlosem Test-USDC ist das Risiko gering. Trotzdem nicht öffentlich als
  „um Geld tippen" bewerben.
- Fragen fürs Gutachten:
  - Ist das Modell überhaupt erlaubnisfähig?
  - Gibt es ein zulässiges Alternativmodell (kostenlos mit gesponserten Preisen, Gewinnspiel)?
  - Welche Märkte kommen in Frage, welches Geo-Blocking ist nötig?
  - Was gilt für Altersverifikation, Spielerschutz (OASIS, Limits) und Steuern
    (Sportwettensteuer 5,3 % in DE)?

**LEGAL-06 · Krypto-Regulierung** · Gate: C · L

- Zu prüfen: MiCA (ist die Plattform mit zentraler Authority über das Escrow ein
  Krypto-Dienstleister?), Geldwäscherecht (GwG, KYC) und Travel Rule. Gehört ins selbe Gutachten
  wie LEGAL-05.

**LEGAL-07 · Marken und Logos** · Gate: A (Logos) / C · S

- Liga- und Vereinslogos (DFL, Premier League, UEFA) sind Marken. Kommerzielle Nutzung ohne Lizenz
  ist riskant, im Kontext „Tippen mit Einsatz" besonders.
- Lösung: für Stufe A auf Logos verzichten (Text-Badges, eigene Farbcodes). Vereinsnamen als reine
  Bezeichnung sind in der Regel unkritisch.

**LEGAL-08 · Lizenz für den Code** · Gate: A · S

- Ein öffentliches Repo ohne LICENSE bedeutet „alle Rechte vorbehalten". Mit D-08 entscheiden.

---

## 4. Roadmap

Die Reihenfolge folgt dem Prinzip: **erst sichern, dann härten, dann Betrieb aufbauen, dann
Produkt-Pflicht, dann testen.** Die Wochen sind grobe Schätzungen für einen Entwickler.

### Sprint 0 — Sichern (1 Tag)

- [ ] D-08 entscheiden, Repo ggf. privat stellen
- [ ] GIT-03 fixen (Creator-Guard), FE-07 fixen (rohe Fehlertexte), ESC-01 fixen (`Buffer` in `settle-league`)
- [ ] WIP auf `phase-6-launch-hardening` committen (GIT-02), alle Branches pushen (GIT-01)
- [ ] Keypairs verschlüsselt sichern, Solana-CLI auf Devnet stellen (ESC-07)
- [ ] Rechtsgutachten anfragen (LEGAL-05/06): längste Vorlaufzeit, läuft parallel

### Sprint 1 — Security-Hardening (Woche 1)

- [ ] **Eine Migration `…_security_hardening.sql`** (Claude und Codex einig über den Umfang):
  1. `users_update_self` droppen, `wallet_address` per Trigger unveränderlich (SEC-01)
  2. Tabellen-Grants global entziehen, pro Tabelle neu vergeben (SEC-11)
  3. `revoke execute on all functions … from public, anon, authenticated`, danach Allowlist
     (SEC-02). Zusätzlich `alter default privileges`, damit neue Funktionen geschlossen starten.
  4. `record_verified_paid_join` und `update_paid_league_state` nur `service_role` (SEC-03, SEC-04)
  5. `get_settlement_winners` und `confirm_league_created` nur `service_role` (SEC-02, SEC-07)
  6. `leagues_insert` droppen, validierte RPC `create_league` plus CHECKs für Ruleset und Splits (SEC-05)
- [ ] Edge Functions anpassen:
  - `verify-paid-join` und `league-lifecycle` auf die Service-Role-RPCs umstellen
  - `score-leagues` mit `safeParse` pro Liga
  - Liga-Erstellung im Web auf die neue RPC umstellen
- [ ] API-01, API-02 (fail-closed), API-05 (Wallet-Wechsel)
- [ ] TEST-01 (pgTAP mit genau diesen Angriffsfällen), TEST-02 (`deno check`), TEST-04 (Node 22)
- [ ] Exit: Alle Angriffsfälle schlagen in pgTAP fehl, `pnpm release:check` ist grün, die CI läuft mit den neuen Jobs

### Sprint 2 — Betrieb aufbauen (Woche 2)

- [ ] D-06, D-10 entscheiden. Domain (OPS-03), API-Plan nach Prüfung der Terms (GAME-02, GAME-01)
- [ ] Supabase Staging + Produktion (OPS-01), Auth-Härtung (SEC-09)
- [ ] Cloudflare Pages mit `_headers` (OPS-02)
- [ ] Cron-Jobs für Gate A (OPS-04), Cleanup (API-03, GAME-06)
- [ ] Monitoring und Alerts (OPS-06), Backup-Restore-Test (OPS-07)
- [ ] Exit: Staging läuft mit echten Spieldaten der Saison 2026/27, Sync und Scoring laufen 48 h ohne Eingriff

### Sprint 3 — Produkt-Pflicht für Stufe A (Woche 3)

- [ ] D-02 entscheiden und ggf. umsetzen
- [ ] FE-01 Landingpage, FE-02 Guards/404, FE-03 Onboarding, FE-04 Mobile-Deep-Links
- [ ] FE-05 Copy-Review, FE-06 + LEGAL-01–04 Rechtsseiten und Meldeweg
- [ ] FE-08 Spielregeln/FAQ, FE-09 Konto löschen, FE-10 Einladungs-Vorschau, FE-13 SEO-Basis
- [ ] OPS-09 Fonts und Logos (LEGAL-07)
- [ ] Paid serverseitig per Flag sperren (D-01)
- [ ] Exit: alle Screens per Screenshot-Review abgenommen (FE-15)

### Sprint 4 — QA und Soft-Launch (Woche 4)

- [ ] TEST-05 E2E für den Free-Flow, TEST-07 Gerätetest, FE-12 Barrierefreiheits-Basis
- [ ] Lighthouse-Pass (Performance, Barrierefreiheit, SEO)
- [ ] Geschlossene Runde mit 10–20 Freunden über einen echten Spieltag
- [ ] Bugfix-Runde, danach **Release A** (öffentlich)

### Track B — Paid-Pilot (ca. 3–4 Wochen nach A)

- [ ] D-03, D-04, D-05 umsetzen: Allowlist, GAME-03 Liga-Zeitraum, ESC-03 kein Rage-Cancel
- [ ] ESC-02 Mint-Check, SEC-06/07 On-Chain-Verifikation von Create und Claim
- [ ] ESC-04 Auto-Lock/Settle/Cancel, ESC-05/06 frische Scores und Serialisierung, ESC-09 Reconciliation
- [ ] OPS-05 RPC-Anbieter, OPS-08 Admin-Storno, TEST-03 Anchor in der CI, TEST-05 Paid-E2E, TEST-08 Lasttest
- [ ] SEC-08 Reveal-Lock
- [ ] Exit: Je eine frische Liga läuft bis Claim und bis Refund. Chain, DB und UI zeigen nach Reload denselben Zustand.

### Track C — Echtgeld (nur nach positivem Gutachten)

- [ ] LEGAL-05/06 umsetzen (Erlaubnis, KYC, Geo-Blocking, Spielerschutz)
- [ ] ESC-11 externes Audit (Kosten typischerweise fünfstellig, Vorlaufzeit Wochen; Angebote einholen)
- [ ] ESC-07 Multisig + Verified Build, ESC-08 KMS-Authority, ESC-10 vollständige Tx-Verifikation
- [ ] DB- und RLS-Audit, Pentest, Incident-Prozess

---

## 5. Laufende Kosten (Schätzung, Preise vor Buchung prüfen)

| Posten                                  | Stufe A                       | Stufe B                             |
| --------------------------------------- | ----------------------------- | ----------------------------------- |
| Supabase Pro (Produktion; Staging Free) | ca. 25 $/Monat                | ca. 25 $/Monat                      |
| API-Football (bezahlter Plan)           | ca. 19–39 $/Monat             | ca. 19–39 $/Monat                   |
| Cloudflare Pages                        | 0 €                           | 0 €                                 |
| Domain                                  | ca. 10–20 €/Jahr              | ca. 10–20 €/Jahr                    |
| Solana-RPC (Devnet)                     | 0 € (Free-Tier)               | 0–49 $/Monat                        |
| Sentry / Uptime                         | 0 € (Free-Tier)               | 0 € (Free-Tier)                     |
| **Summe laufend**                       | **ca. 45–65 $/Monat**         | **ca. 45–115 $/Monat**              |
| Einmalig: Anwalt (Impressum/DS/AGB)     | Vorlagen oder ca. 500–1.500 € | —                                   |
| Einmalig: Glücksspiel-Gutachten         | — (für C)                     | ca. 2.000–5.000 € (grobe Schätzung) |

---

## 6. Was schon gut ist (darauf baut der Launch auf)

- Die Scoring-Engine ist rein funktional, hat 100 % Coverage und einen Parity-Test gegen die Deno-Kopie.
- Das Anchor-Programm berechnet die Beträge selbst. Eine kompromittierte Authority kann Gewinner
  bestimmen, aber nie einen beliebigen Betrag auszahlen. Das ist ein starkes Grundmuster.
- Das Claim-Muster vermeidet Compute-Limits und Probleme mit fehlenden ATAs.
- `verify-paid-join` prüft die Member-PDA korrekt. Es fehlt nur der letzte Riegel (SEC-03).
- Der Tipp-Lock ist serverseitig (`upsert_prediction`), Prediction-Writes laufen nur per RPC.
- Die Secrets werden timing-safe verglichen, der Tiebreaker ist deterministisch.
- Es sind keine Secrets im Git: `.env` ist ignoriert, getrackt ist nur `.env.example`.

---

## 7. Abstimmung Claude ↔ Codex

**Vorgehen:** Claude und Codex (CLI 0.164, read-only Sandbox) haben das Repo unabhängig
voneinander geprüft. In einer zweiten Runde hat Codex alle Zusatzfunde von Claude im Code
nachgeprüft und zu vier Strategiefragen Stellung genommen. Die schwersten Funde hat Claude live
gegen die lokale DB bestätigt (Rollback, keine Daten verändert).

### Wer hat was gefunden

| Nur Claude                                                                                         | Nur Codex                                                                  | Beide                                                          |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| SEC-01 Wallet überschreibbar, SEC-03 Paid-Join-Bypass, SEC-04 Status-Bypass                        | GIT-03 Regression in der Phase-6-Migration                                 | SEC-02 Function-Grants (Codex vermutet, Claude live bestätigt) |
| ESC-01 `Buffer` in `settle-league`, SEC-05 globaler Scoring-DoS                                    | SEC-07 `confirm_league_created` ungeprüft, ESC-05 veraltete Scores         | ESC-02 Mint-Check, API-01/02 fail-open                         |
| ESC-03 Rage-Cancel, ESC-04 kein Auto-Lock                                                          | ESC-06 parallele Requests, ESC-09 Reconciliation                           | GAME-01 Saison/API-Plan, OPS-04 Scheduler                      |
| ESC-07 Hot-Key-Upgrade-Authority + CLI auf Mainnet, GIT-01 Repo öffentlich + nicht gepusht         | API-05 doppelte Wallet-Listener, FE-02 keine Router-Guards                 | TEST-05 Browser-E2E, LEGAL-05 Glücksspielrecht                 |
| OPS-09 Fontshare/Logos, LEGAL-04 DSA, FE-09 Konto löschen, FE-10 Link-Vorschau, SEC-09 Auth-Signup | TEST-04 Node 20 vs. 22, FE-07 rohe Fehlertexte, GAME-02 API-Football-Terms | ESC-11 Audit, LEGAL-02 Datenschutz                             |

### Wo wir unterschiedlicher Meinung waren und wie es aufgelöst wurde

| Thema                          | Claude                                                                                                  | Codex                                                                             | Ergebnis im Plan                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Login für die Free-Beta (D-02) | Eher E-Mail zusätzlich: Wallet-Pflicht schreckt Nicht-Krypto-Fans ab, Erinnerungen brauchen einen Kanal | SIWS-only: E-Mail bringt eine zweite Identität mit Verknüpfungs- und Merge-Logik  | **SIWS-only für A**, Abbruchquote im Soft-Launch messen, E-Mail nur bei schlechter Conversion nachrüsten. Passt auch zur Stack-Vorgabe in CLAUDE.md. |
| Rage-Cancel (ESC-03)           | Sperre in `league-lifecycle` reicht, nur sie hat den Authority-Key                                      | Programmänderung nötig, die Edge-Function-Sperre reicht nicht                     | **Beides, gestaffelt:** Function-Sperre für B (reicht, solange der Key nur dort liegt), Programmänderung mit Timeout für C.                          |
| Auto-Lock (ESC-04)             | Eigener Cron-Job zur Deadline                                                                           | `settle-league` lockt selbst nach der Deadline                                    | **Codex-Variante als Minimal-Fix**, Cron zusätzlich für den pünktlichen UI-Status.                                                                   |
| Mobile Wallets (FE-04)         | Gate A: die meisten Nutzer tippen am Handy, ohne Deep-Link geht dort nichts                             | Runde 1: P1 für die Beta, Runde 2: P2                                             | **Gate A.** Ohne mobilen Login ist die Free-Beta für die Mehrheit nicht nutzbar.                                                                     |
| Test-USDC-Pilot (D-03)         | Allowlist-Pilot, sobald die Gates „B" erledigt sind                                                     | Kein Pilot, solange P0, Cancel-Semantik, Authority und Rechtsgrundlage offen sind | **Kein Widerspruch:** Der Pilot startet erst nach allen Gates „B". Wertloses Test-USDC ist rechtlich unkritisch, wird aber nicht beworben.           |
| Fontshare/Logos                | DSGVO-Risiko (Abmahnungen wie bei Google Fonts)                                                         | Drittanbieter-Thema, kein bewiesener Verstoß                                      | **Selbst hosten.** Kostet wenig und löst Datenschutz, Performance und Marken (LEGAL-07) zugleich.                                                    |
