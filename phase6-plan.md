# Phase 6 — Browser-E2E, Spielplan und vollständiger Liga-Lifecycle

## Ziel

Der bezahlte Devnet-Flow soll nicht nur technisch funktionieren, sondern im
Browser von einer echten Wallet aus vollständig benutzbar sein:

`Liga erstellen → beitreten → Spielplan laden → Tipps abgeben → locken →
Ergebnisse synchronisieren → settlement → Gewinne/Refund claimen`

Mainnet bleibt außerhalb dieser Phase. Phase 6 ist weiterhin Devnet/Testnet,
mit reproduzierbaren Testdaten und klaren Fehlermeldungen.

## Aktueller Stand

- [x] Bezahlte Liga erstellen inklusive Cosign-Function funktioniert.
- [x] Zwei Wallets können derselben bezahlten Liga beitreten.
- [x] Realtime-Notifications erzeugen keine doppelten Subscriptions mehr.
- [x] Liga-Lock funktioniert on-chain und wird in der DB als `live` gespeichert.
- [x] Devnet-Contract-Smoke-Tests für Create/Join/Lock/Settle/Claim und
      Cancel/Refund sind grün.
- [x] `pnpm typecheck` und `pnpm lint` sind nach dem Lock-Fix grün.
- [ ] Browser-E2E mit Phantom ist noch nicht als automatisierter Test
      reproduzierbar.
- [ ] Der echte Spielplan-Import ist für den lokalen Testfall noch nicht
      ausreichend verlässlich; die aktuelle Liga nutzt lokal gesetzte
      Dev-Fixtures.
- [ ] Der End-to-End-Flow nach dem Lock — Tipps, Ergebnisse, Settlement und
      Claim — muss noch einmal vollständig über die UI geprüft werden.

## Reihenfolge der offenen Arbeit

### 1. P0 — Spielplan zuverlässig laden

- Prüfen, warum die Ligaansicht bei `Spielplan wird geladen …` hängen bleibt.
- Network-Response von `sync-fixtures` und den Query-Status in
  `useMatchday.ts` sichtbar machen.
- `schedule_synced_at`, `has_error` und die Anzahl der Fixtures in der UI
  getrennt darstellen.
- Fehlerzustand mit Retry-Button anzeigen; kein endloser Spinner.
- Für lokale E2E-Tests einen reproduzierbaren Fixture-Seed als Script oder
  Migration anlegen — keine manuellen DB-Insert-Befehle mehr.
- Akzeptanz: Eine neue Liga zeigt nach dem Sync mindestens ein Matchday und
  der Spielplan bleibt auch nach Reload sichtbar.

### 2. P0 — Tipps im Browser testen

- Mit Wallet 1 und Wallet 2 je mindestens einen Tipp abgeben.
- Prüfen, dass Auto-Save vor Kickoff funktioniert.
- Prüfen, dass ein Tipp nach Kickoff serverseitig blockiert wird.
- Prüfen, dass Matchday-Wechsel, Reload und mobile Darstellung den Tippstand
  nicht verlieren.
- Akzeptanz: Beide Wallets sehen ihre eigenen Tipps; gesperrte Fixtures lassen
  sich nicht mehr verändern.

### 3. P0 — Vollständigen Lifecycle über die UI ausführen

Testlauf mit einer frischen Liga und zwei Wallets:

1. Liga erstellen.
2. Wallet 1 und Wallet 2 beitreten lassen.
3. Spielplan laden und Tipps speichern.
4. Als Creator locken.
5. Fixtures als beendet/final synchronisieren.
6. Scoring ausführen.
7. Settlement ausführen.
8. Mit dem Gewinner claimen.
9. Mit einer zweiten Testliga Cancel und Refund prüfen.

Für jeden Schritt müssen Transaktionssignatur, DB-Status und sichtbarer
UI-Status zusammenpassen. Wiederholte Requests müssen idempotent bleiben.

### 4. P1 — Automatisierte Browser-E2E-Suite

- Einen Wallet-Adapter für Devnet-Testwallets bereitstellen, damit die Tests
  nicht von einem bereits eingeloggten Phantom-Konto abhängen.
- Mindestens folgende Tests automatisieren:
  - Paid create + join mit zwei Wallets
  - Lock als Creator; Lock als Nicht-Creator wird abgewiesen
  - Tipp speichern und nach Kickoff ablehnen
  - Settlement + Claim
  - Cancel + Refund
  - Wallet-Wechsel ohne falsche Benutzer-/Liga-Zuordnung
- Konsolenfehler und fehlgeschlagene Edge-Function-Responses im Testreport
  ausgeben.

### 5. P1 — Daten- und Fehlerzustände härten

- Alle Edge Functions auf Deno-kompatible APIs prüfen; insbesondere keine
  ungeschützte Node-`Buffer`-Verwendung.
- HTTP-Fehler aus Supabase Functions inklusive Response-Body anzeigen.
- Draft-Ligen nach abgebrochenem Create-Flow markieren oder bereinigen,
  statt unendlich viele Test-Drafts anzusammeln.
- Race Conditions bei doppeltem Join, Lock, Settlement und Claim testen.
- Realtime-Verbindung nach Tab-Wechsel, Reload und Wallet-Wechsel prüfen.

### 6. P1 — Fixture- und Scoring-Betrieb

- `sync-fixtures` und `sync-results` für Cron-Betrieb dokumentieren.
- Verhalten bei verschobenen, abgesagten und live laufenden Spielen prüfen.
- Sicherstellen, dass nur finale Ergebnisse gewertet werden.
- Settlement blockieren, solange noch offene Fixtures vorhanden sind, und den
  Grund verständlich im UI anzeigen.

### 7. P2 — Release-Vorbereitung

- Devnet- und Mainnet-Konfiguration strikt trennen.
- Secrets ausschließlich in Supabase/Vercel-Umgebungsvariablen halten.
- Origin-, JWT-, Cron- und Settlement-Secret-Konfiguration prüfen.
- Contract- und Datenbank-Audit vor Mainnet durchführen.
- Rechtliche Prüfung für Echtgeld-/Wettspielbetrieb vor einer Aktivierung.
- Mobile Chrome/Safari und mindestens ein Wallet auf iOS/Android testen.

## Exit-Kriterien

- Eine frische Liga kann im Browser mit zwei Testwallets vollständig bis Claim
  durchgespielt werden.
- Spielplan lädt deterministisch; Sync-Fehler zeigen einen Retry-Zustand.
- Lock, Settlement und Claim zeigen nach Reload denselben Status wie Chain und
  Datenbank.
- Cancel/Refund funktioniert für eine zweite frische Liga.
- Automatisierte Browser-E2E-Tests decken die kritischen P0-Flows ab.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build` und
  `pnpm release:check` sind grün.
- Kein Mainnet-Release ohne externes Contract-Audit und rechtliche Freigabe.

## Nächster konkreter Schritt

Als Erstes den hängenden Spielplan reproduzieren und die Response von
`sync-fixtures` direkt im Browser/Function-Log prüfen. Danach den lokalen
Fixture-Seed dauerhaft als Test-Setup anlegen und den Tipp-Flow mit zwei
Wallets durchspielen.
