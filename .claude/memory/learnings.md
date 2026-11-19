# Team-Learnings

## Phase 0 (2026-07-12)

- **Design:** Reines `#0B0E14` wirkt trotz Blau-Stich flach — erst ein sehr
  subtiler radialer Accent-Glow (rgba-Accent ≤ 0.07) am oberen Rand gibt den
  Glass-Cards Tiefe. Erkenntnis aus dem Screenshot-Review, gehört jetzt zum Basis-CSS.
- **Design:** Geist Mono rendert Nullen als Slashed Zero — bei Stat-Zahlen
  gewollt (Daten-Charakter), im Fließtext vermeiden.
- **Tech:** pnpm 11 blockt Build-Scripts per Default → `allowBuilds` in
  pnpm-workspace.yaml pflegen (esbuild + vue-demi müssen laufen).
- **Tech:** ESLint `no-undef` in TS/Vue-Projekten abschalten — der Compiler
  prüft das; die Regel feuert sonst falsch auf DOM-Globals.
- **Tech:** Tailwind v4 `@theme` kann in einem Workspace-Package liegen und per
  `@import` in die App geholt werden → Design-Tokens haben eine Single Source.
- **Supabase:** Tabellen aus eigenen Migrations bekommen lokal KEINE
  Default-Grants — ohne explizites `grant ... to service_role/authenticated/anon`
  scheitern selbst Service-Role-Zugriffe mit 42501. Grants gehören ans Ende
  jeder Schema-Migration; RLS gated darüber.
- **Architektur:** Edge Functions können keine Workspace-Pakete importieren —
  der SIWS-Message-Builder existiert deshalb doppelt (shared + functions/_shared),
  der Vitest-Test pinnt das kanonische Format.

## Phase 1 (2026-07-13)

**Entscheidung:** ✅ Ship it (mit 2 offenen Nice-to-fix für Phase 1.1, siehe unten)

**Was gut lief:**

- QA hat RPC-Pfade live gegen die DB getestet statt nur Unit-Tests zu mocken —
  dadurch wurde der pgcrypto/search_path-Bug real gefunden statt erst in Prod.
  Das ist jetzt Standard: QA testet Postgres-Funktionen/RLS immer live via psql,
  nicht nur über die Application-Layer.
- Reviewer hat eine kritische RLS-Lücke aus Phase 0 gefunden (league_members_insert_self
  erlaubte Self-Insert an jedem Guard vorbei) — der Fix war sauber: Policy komplett
  gedroppt statt geflickt, Creator-Membership über SECURITY-DEFINER-Trigger atomar
  gemacht, FOR-UPDATE-Lock gegen Join-Races. Vorbildliche Lösung, als Pattern übernehmen.
- Ein-Zeilen-Fixes (wie der pgcrypto search_path) direkt inline vom Orchestrator
  statt vollen Fix-Loop mit Senior Dev — spart eine Runde, solange der Fix trivial
  und eindeutig ist und danach re-verifiziert wird.

**Was beim nächsten Mal anders laufen soll:**

- Senior Dev / Reviewer: Bei JEDER neuen Migration, die auf einer Tabelle aus einer
  früheren Phase aufbaut, explizit alle bestehenden RLS-Policies dieser Tabelle
  auflisten und gegen die neuen SECURITY-DEFINER-Pfade prüfen — nicht erst der
  Reviewer soll das finden. Grund: Phase-0-Policies wurden ohne Blick auf spätere
  Join/Remove-Guards geschrieben und waren dadurch ein offenes Scheunentor. Checkliste:
  "Gibt es eine bestehende INSERT/UPDATE/DELETE-Policy, die die neue Funktion umgeht?"
- Senior Dev: RPCs, die Extensions wie pgcrypto nutzen, brauchen von Anfang an
  `set search_path = public, extensions` (nicht nur `public`) — direkt beim Schreiben
  mitdenken statt erst durch QA-Fail zu lernen (siehe Technische Notizen).
- Reviewer: Nice-to-fix-Funde (remove_member wirft falschen Error-Code bei fehlender
  Liga; ein Event-Listener außerhalb onMounted) nicht nur notieren, sondern als
  kleine Folge-Tickets/TODO-Kommentare im Code hinterlassen, damit sie in Phase 1.1
  nicht verloren gehen.

**Technische Notizen für später:**

- Supabase/Postgres: `gen_random_bytes` (pgcrypto) liegt im `extensions`-Schema,
  nicht in `public`. RPCs mit `set search_path = public` schlagen fehl — braucht
  `set search_path = public, extensions`. Gilt für jede Funktion, die Crypto-Utilities
  aus Extensions zieht.
- RLS-Pattern für Join-Flows: Membership-Writes ausschließlich über SECURITY-DEFINER-
  RPCs erlauben, keine offene INSERT-Policy auf der Members-Tabelle — sonst umgehen
  Clients Member-Limits, Status-Checks und Remove-Guards direkt per REST/JS-Client.
- Race-Conditions bei Join-Limits: `select ... for update` auf die Liga-Zeile vor dem
  Member-Count-Check verhindert TOCTOU-Races bei gleichzeitigem Beitritt zweier User.
- Fix-Loop-Statistik dieser Phase: 0 Senior-Dev-Runden für den QA-Blocker (Inline-Fix),
  1 Runde für den Reviewer-Blocker — insgesamt schlank. Lange Build-Agent-Sessions
  (hier durch Session-Limit unterbrochen) sind aber ein Kostenrisiko; bei absehbar
  großem Scope (10 Komponenten + Migration + Views in einem Rutsch) den Senior-Dev-Auftrag
  vorab in 2 kleinere Teilaufträge splitten (z. B. "DB + RPCs" / "UI-Komponenten + Views").

## Phase 2 — Predictions + Scoring (2026-07-13)

**Entscheidung:** ✅ Ship it (mit Backlog für Phase 2.1, siehe unten)

**Was gut lief:**

- Das RLS-Drop+RPC-Muster aus Phase 1 ("keine offene INSERT/UPDATE-Policy, alle
  Membership-/Prediction-Writes nur via SECURITY-DEFINER-RPC mit serverseitigem
  Kickoff-Lock-Check") wurde diesmal von Anfang an befolgt, ohne dass der Reviewer
  es einfordern musste. Das Learning aus Phase 1 hat direkt gewirkt — genau der
  Zweck dieser Datei. Weiter so: bei JEDER neuen Tabelle mit User-Writes zuerst
  fragen "RPC oder offene Policy?", Default ist RPC.
- Scoring-Engine als pure Funktion (Single Source in `packages/shared` + gepinnter
  Deno-Kopie) mit 100 % Coverage-Threshold und einem Parity-Test, der beide
  Implementierungen gegeneinander pinnt, ist ein robustes Pattern für Code, der
  Geld verteilt und aus Architekturgründen doppelt existieren muss (Edge Functions
  können keine Workspace-Packages importieren). Als Standard für jede zukünftige
  Money-Logic übernehmen.
- QA hat die Migration live via `supabase db reset` + Kickoff-Lock- und
  Reopen-Szenarien (Verlegung) end-to-end gegen echte RPC-Calls getestet statt nur
  zu mocken — dadurch kam der Build mit 0 QA-Fix-Runden durch. Bestätigt das
  Phase-1-Learning "Postgres-Funktionen/RLS immer live testen".

**Was beim nächsten Mal anders laufen soll:**

- Senior Dev: Nicht-reaktive Zeit-Reads in Vue (`Date.now()` direkt in einem
  `computed`) sind eine wiederkehrende Falle bei allem, das auf Kickoff-Lock/
  Countdown/Reveal basiert — der Reviewer musste das diesmal fangen
  (`isFixtureOpen` feuerte beim Erreichen von Countdown 0 clientseitig nie neu).
  Ab sofort: JEDE zeitbasierte UI-Bedingung geht über ein reaktives `useNow()`-Tick
  (Composable existiert jetzt in diesem Repo), nie über einen rohen `Date.now()`-
  Read in `computed`/Template. Reviewer soll das gezielt als Checklist-Punkt prüfen,
  sooft eine Deadline/Lock/Countdown-Logik im Diff auftaucht.
- Senior Dev: `.env.example` bei JEDER neuen Env-Var (hier: CRON_SECRET + weitere
  Edge-Function-Keys) im selben Commit pflegen, nicht erst wenn der Reviewer es
  bemerkt. Das ist jetzt der zweite Fund dieser Art im Projekt (siehe CLAUDE.md-Regel
  ".env.example pflegen") — beim Anlegen einer neuen Env-Var sofort miterledigen,
  nicht als Nachgedanke behandeln.
- Reviewer: Weiter so mit dem Muster "kritischer Fund → 1 gezielte Fix-Runde →
  verifizieren → approve", statt bei Nice-to-fixes den Loop unnötig zu verlängern.
  Genau richtig kalibriert in dieser Phase (1 Runde, beide Blocker real und beide
  sauber gefixt).

**Technische Notizen für später:**

- Vue-Reaktivität: `Date.now()`/`new Date()` innerhalb eines `computed` ist NICHT
  reaktiv — Vue trackt keine Zeit-Dependency. Für Countdown/Lock/Reveal-Logik immer
  über ein tickendes `ref` (z. B. `useNow()` mit `setInterval`) lesen, das im
  computed als Dependency erscheint.
- Scoring-Kaskade (Prediq-Standard): exact(4) → goal_diff(3, NUR wenn kein Remis!)
  → tendency(2). Der Remis-Sonderfall bei goal_diff ist der klassische Bug-Ort —
  Pflicht-Testfall in jeder Scoring-Änderung.
- Money-kritischer Code, der aus Architekturgründen doppelt existieren muss (Shared-
  Package + Edge-Function-Kopie), braucht einen Parity-Test, der beide Implementierungen
  gegen dieselben Fixtures laufen lässt — sonst drifted die Kopie unbemerkt.
- CRON_SECRET-Vergleich sollte timing-safe sein (`crypto.timingSafeEqual` o. Ä.),
  nicht `===`/String-Vergleich — aktuell offen, siehe Backlog unten.
- `previous_rank` für das ▲/▼-Leaderboard-Delta wird nur für tatsächlich geänderte
  Zeilen neu geschrieben — bei Ties/Nicht-Änderungen kann der Wert stale werden.
  Beim nächsten Scoring-Refactor: entweder jede Zeile pro Lauf neu schreiben oder
  Delta serverseitig statt aus altem `previous_rank` berechnen.

**Backlog / Nice-to-fixes für Phase 2.1 (nicht blockierend, kein Scoring-/Write-Risiko):**

1. `previous_rank`-Staleness beim ▲/▼-Delta im Leaderboard (score-leagues schreibt
   nur geänderte Zeilen) — siehe technische Notiz oben.
2. `useAutoSaveTip`: Error-Pfad kann Nutzereingabe nach einem fehlgeschlagenen Save
   verwerfen, weil der initiale Watch den `'error'`-State nicht guarded.
3. CRON_SECRET-Vergleich in den Edge Functions ist nicht timing-safe.
4. Reveal-RLS ist rein zeitbasiert (Kickoff-Zeitpunkt) — bei verlegten Spielen
   (Postponement) werden fremde Tipps ggf. vorzeitig sichtbar, weil die Verlegung
   die Lock-Zeit ändert, die RLS-Policy aber (vermutlich) am ursprünglichen
   Kickoff-Zeitstempel hängt. Vor Phase 3 prüfen, ob Reveal-Policy auf denselben
   dynamischen Lock-Mechanismus wie der Kickoff-Lock selbst umgestellt werden muss.
5. Cron-Scheduling (pg_cron für `sync-fixtures`/`score-leagues`) ist als
   Deployment-Aufgabe noch nicht eingerichtet — vor Produktivbetrieb nachholen.

## Phase 2.1 — Wettbewerb-Zuordnung für Ligen (2026-07-13)

**Entscheidung:** ✅ Ship it (mit Backlog unten, keiner der Punkte ist Scoring-/Write-/Security-kritisch)

**Was gut lief:**

- Visionärs "dreifache Single Source" (`competitions`-Tabelle als RPC-Whitelist +
  Picker-Datenquelle + Season-Mapping in einem) hat verhindert, dass Frontend und
  Backend unterschiedliche Vorstellungen von gültigen Wettbewerben/Saisons entwickeln —
  guter Default für jedes künftige Nachschlage-/Whitelist-Problem: eine Tabelle,
  drei Verbraucher, keine Kopien.
- Der Sync-Trigger-Pattern ("dünne user-authentifizierte Edge Function ruft intern
  den privilegierten Sync an, `CRON_SECRET` bleibt serverseitig") ist eine saubere
  Wiederverwendung des Prinzips aus Phase 2 (Money-kritische Secrets nie Richtung
  Client) — als Standardmuster übernehmen, sobald ein User-Flow einen sonst
  Cron-only-Prozess anstoßen soll.
- Design hat `CompetitionBadge` konsequent als einzige Render-Quelle für
  Wettbewerb-Chips wiederverwendet (Wizard, Detailseite, Bind-Sheet) statt
  Duplikate — reduziert Drift-Risiko, gleiches Prinzip wie die Scoring-Parity-Regel,
  nur auf UI-Ebene.
- QA hat den Angriffspfad nicht nur gegen die neuen RPCs getestet, sondern aktiv
  versucht, sie über eine ALTE Policy zu umgehen (REST-PATCH direkt auf
  `competition_id`) — genau die Live-Angriffs-Denke, die in Phase 1 als Standard
  festgelegt wurde, hat hier den einzigen wirklich kritischen Bug gefunden.

**Was beim nächsten Mal anders laufen soll:**

- **Kernproblem dieser Phase:** Beide Blocker (Fix-Loop A: alte
  `leagues_update_creator`-Policy umging den Rebind-Guard; Fix-Loop B: fehlendes
  Row-Locking im Rebind-Guard, TOCTOU-Race) waren exakt die zwei Checklisten-Punkte,
  die in den Phase-1- und Phase-1-Race-Learnings bereits wortwörtlich stehen
  ("Gibt es eine bestehende INSERT/UPDATE/DELETE-Policy, die die neue Funktion
  umgeht?" und "`select ... for update` vor jedem Check-then-Write"). Sie wurden
  trotzdem erst von QA/Reviewer gefunden statt beim Bauen. Grund: Der Senior Dev
  liest `learnings.md` offenbar als allgemeine Orientierung zu Beginn, wendet die
  Punkte aber nicht als konkrete, abhakbare Schritte auf JEDE neue Migration/RPC an.
  **Ab sofort verbindlich:** Der Senior Dev führt bei jeder Migration, die eine
  bestehende Tabelle berührt ODER einen Check-then-Write-Pfad einführt, direkt im
  PR/Commit eine kurze explizite Selbstprüfung durch (z. B. als Kommentarblock in
  der Migration oder im Übergabe-Text an QA):
  1. `select * from pg_policies where tablename = '<table>'` (oder `\d+`) ausführen
     und jede bestehende Policy einzeln gegen den neuen SECURITY-DEFINER-Pfad prüfen.
  2. Jede Funktion, die "prüfe Zustand X, dann schreibe abhängig davon" macht, MUSS
     `for update`/`for share` auf der geprüften Zeile haben — das ist keine
     Optimierung, sondern Pflichtbestandteil, bevor die Funktion als fertig gilt.
     Diese zwei Schritte sind jetzt keine Nice-to-have-Erinnerung mehr, sondern gehören
     in den Build-Feature-Ablauf als Bau-Zeit-Gate, nicht als QA-Fangnetz.
- Reviewer/QA: Weiter so mit "1 gezielter Fix pro Runde, danach re-verifizieren" —
  aber die Tatsache, dass beide Runden dieselbe bereits dokumentierte Fehlerklasse
  betrafen, ist ein Signal an den CEO/Orchestrator: Wenn ein Learnings-Punkt zwei
  Phasen in Folge real auftritt, sollte er beim nächsten Kickoff des Senior Dev
  explizit als Pflicht-Zitat im Auftrag mitgegeben werden, nicht nur implizit über
  "lies learnings.md" vorausgesetzt werden.

**Technische Notizen für später:**

- Rebind-/Guard-Pattern für "ändere Zuordnung nur wenn abhängiger Zustand leer ist"
  (hier: `competition_id` nur änderbar bei 0 Predictions) braucht IMMER `select ...
for update` auf der geänderten Zeile UND — falls der abhängige Zustand in einer
  anderen Tabelle liegt und gleichzeitig neu entstehen kann (hier: `predictions`) —
  zusätzlich `for share`/`for update` auf dem Insert-Pfad in dieser anderen Tabelle,
  sonst reicht das Lock auf der einen Seite nicht, um die Race zu schließen.
- Alte Phase-0/1-Policies auf Tabellen, die später RPC-only-Write-Pfade bekommen,
  sterben nicht automatisch mit — sie müssen aktiv gedroppt werden, sobald ein
  Feld über eine neue RPC-Guard-Logik läuft, sonst bleibt ein REST-PATCH-Schlupfloch
  parallel zum RPC bestehen (zweiter Fund dieser Art nach Phase 1, siehe dort).
- Saison-Seed-Daten für Devnet-Testing sollten sich nicht an die "aktuelle reale
  Saison" binden, wenn das Ziel end-to-end-testbare, in der Zukunft liegende
  Fixtures sind — sonst korrelieren Systemdatum und Seed-Daten zufällig und der
  Tipp-Flow wird unbemerkt untestbar (siehe Backlog Punkt 1 unten).

**Backlog / Nice-to-fixes (nicht blockierend):**

1. Seed-Season `'2025'` liegt bei aktuellem Systemdatum (Juli 2026) für alle
   gesäten Ligen bereits vollständig hinter dem Kickoff-Zeitpunkt — der Tipp-Flow
   ist auf Devnet dadurch aktuell nicht end-to-end spielbar. Vor dem nächsten
   Feature-Test: Seed auf eine Season/Fixtures mit garantiert zukünftigem Kickoff
   umstellen (z. B. synthetische Testliga mit Fixture-Daten relativ zu `now()`
   statt fixem Saison-Label).
2. `canChange`-Flackern in `LeagueDetailView`: Zustand zeigt kurz einen falschen
   Wert, bevor der `league_binding_status`-Ladevorgang abgeschlossen ist — Skeleton/
   Loading-Guard ergänzen, bis der Bindungsstatus sicher geladen ist.
3. `request-league-sync` hat keinen Fetch-Timeout gegen den externen Sync-Aufruf —
   bei einem hängenden Downstream-Call blockiert die Funktion unbegrenzt; Timeout +
   sauberer Fehlerpfad ergänzen.
4. (fortlaufend aus Phase 2) `previous_rank`-Staleness, `useAutoSaveTip`-Error-Pfad,
   nicht-timing-safe CRON_SECRET-Vergleich, zeitbasierte Reveal-RLS bei
   Postponements, fehlendes pg_cron-Scheduling — weiterhin offen, siehe Phase-2-
   Abschnitt oben.

## Phase 3 — On-Chain-Preispool (2026-07-16)

**Entscheidung:** ✅ Ship it als Phase-3-Fundament, ABER mit verbindlichem
Phase-3.1-Pflichtticket (siehe Backlog unten), das VOR dem ersten echten
Devnet-Durchlauf des bezahlten Flows abgearbeitet sein muss. Begründung: Der
Anchor-Kern (Betragsberechnung on-chain, Claim-Muster, State-Guards, 12
Angriffstests) ist real getestet und hält dem Audit stand; die zwei kritischen
Reviewer-Funde liegen in der Peripherie und sind aktuell nicht ausnutzbar, weil
der bezahlte Flow mangels Lifecycle-Wiring (`create_league`/`lock_league`/
`cancel_league` haben keinen Aufrufer im Web) end-to-end gar nicht auslösbar
ist. "Nachbessern jetzt" hätte hier nur Peripherie-Code für einen Flow gehärtet,
der noch gar nicht scharf geschaltet ist — das Pflichtticket VOR Live-Schaltung
ist der richtige Kompromiss zwischen Sorgfalt und Over-Engineering an einer noch
inerten Stelle.

**Was gut lief:**

- Visionärs Kernentscheidung "Authority bestimmt WER gewinnt, nie WIEVIEL"
  (Programm berechnet Payouts selbst aus on-chain Splits, `floor` + Checked-Math,
  Rundungsrest deterministisch an Platz 1) ist ein starkes, wiederholbares Muster
  für jedes künftige Zentrale-Authority-Design: der Blast-Radius einer
  kompromittierten/böswilligen Authority bleibt auf "falsche Gewinner" begrenzt,
  nie auf "beliebiger Betrag". Als Standard für jedes weitere On-Chain-Feature
  mit zentraler Autorität übernehmen.
- Claim-Muster statt Push (Gewinner holt selbst ab, trägt eigene Rent) hat das
  erwartete Compute-Limit-/ATA-Problem eines Massen-Transfers von vornherein
  vermieden — Architekturentscheidung hat sich im Test bestätigt (kein Sonderfall
  für fehlende ATAs nötig).
- QA hat vor dem eigentlichen Testen zuerst festgestellt, dass die
  Anchor-Toolchain lokal nie installiert war, sie selbst installiert und DANN
  getestet — dadurch kam heraus, dass das Programm gar nicht kompilierte (3 echte
  Rust-Fehler in genau den geldbewegenden Instruktionen) und die 20 "grünen"
  Tests nie liefen. Das war keine Nebensache, sondern der wertvollste einzelne
  Schritt dieser Phase: ohne diese Investition wäre nicht kompilierender
  Geld-Code fast durchgerutscht. Toolchain-Verfügbarkeit für Money-Code (Anchor,
  Solidity, o. Ä.) ab jetzt aktiv von QA verifizieren, nicht stillschweigend
  von einer vorherigen Session voraussetzen.
- Trotz zweier Session-Limit-Unterbrechungen hat der Senior Dev nahtlos an der
  Abbruchstelle weitergebaut, ohne Kontextverlust/Doppelarbeit — bestätigt, dass
  das aktuelle Vorgehen (Orchestrator prüft Working Tree nach Wiederaufnahme)
  für diese Größenordnung an Scope trägt.
- Reviewer hat trotz nur 0 Fix-Loop-Runden nicht einfach "approved" gestempelt,
  sondern klar zwischen "kritisch, aber aktuell nicht ausnutzbar" und "PFLICHT
  vor Live-Schaltung" unterschieden, statt entweder zu blocken oder unter den
  Tisch fallen zu lassen. Genau die richtige Kalibrierung für Peripherie-Bugs an
  einem noch inerten Flow.

**Was beim nächsten Mal anders laufen soll:**

- Senior Dev: "Geld-Code, der nie kompiliert/getestet wurde, ist nicht fertig."
  `anchor build` + `anchor test` (bzw. das Äquivalent im jeweiligen Stack) sind
  ab sofort Teil der Bau-Zeit-Definition-of-Done, nicht optional/nachgelagert —
  vor der Übergabe an QA selbst einmal grün laufen lassen, wenn die Toolchain
  verfügbar ist. Falls die Toolchain lokal fehlt: das explizit im Übergabetext an
  QA vermerken ("Tests wurden nicht selbst ausgeführt, Toolchain fehlt hier"),
  statt stillschweigend "20 Tests" zu behaupten, ohne sie gelaufen zu sein.
- Senior Dev/Reviewer: Tiebreaker/Determinismus bei JEDER Geldverteilung ist jetzt
  zum ZWEITEN Mal (nach dem Phase-2-Leaderboard-`previous_rank`-Fund) ein
  Fix-würdiger Fund — hier: `settle-league` sortiert nur nach `rank` ohne
  Stable-Sort-Tiebreaker, bei Punktegleichstand ist die Auszahlungsreihenfolge
  nicht-deterministisch. Ab sofort verbindliche Checkliste-Frage bei JEDER
  Ranking-Query, die Geld/Gewinner ableitet: "Was passiert bei exaktem
  Gleichstand — ist die Sortierung total geordnet (sekundäres/tertiäres
  Tie-Break-Feld), oder kann Postgres/das Programm zwei Läufe unterschiedlich
  sortieren?" Nicht erst der Reviewer soll das finden, das ist jetzt ein
  bekanntes Muster.
- Senior Dev: `confirm_paid_join` validiert nur das Tx-SIGNATUR-FORMAT (Regex),
  nicht die Tx selbst on-chain — das erlaubt einem Client, mit einer beliebigen
  aber formvalide aussehenden Zeichenkette eine DB-Membership ohne echte Zahlung
  zu erzeugen. DECISIONS.md hatte das Risiko als "verunreinigt nur das
  Leaderboard" unterschätzt; der Reviewer hat den echten Blast-Radius gefunden
  (Fake-Member landet im Scoring, kann in die Top-N rutschen, dort hat er keine
  on-chain Member-PDA → `settle_league` schlägt für die GESAMTE Liga fehl,
  inklusive echter Gewinner). Lektion: Bei "Client bestätigt einen On-Chain-Tx"-
  Mustern reicht Format-Validierung nie — die Instruktion/Tx muss serverseitig
  gegen die Chain verifiziert werden (Signatur existiert, richtiges Programm,
  richtige Accounts/Beträge), sonst ist es nur Security-Theater mit Regex.
- Visionär/CEO: Bei Multi-Phasen-Features mit bewusst inertem Teil-Flow (hier:
  Paid-Flow ohne Lifecycle-Wiring) das Scope-Ende explizit als "Fundament ohne
  Aufrufer" benennen UND direkt ein benanntes Folgeticket (Phase X.1) mit
  Pflicht-Gate anlegen, statt es implizit im Reviewer-Text stehen zu lassen —
  sonst besteht das Risiko, dass "Ship it" beim nächsten CEO-Review als "fertig"
  fehlinterpretiert wird, obwohl der Flow nie scharf geschaltet war.

**Technische Notizen für später:**

- Anchor/Toolchain: `anchor build`/der IDL-Build von Anchor 0.30.1 bricht auf
  modernem Host-`rustc` (≥ 1.80) — `Cargo.lock` pinnt `proc-macro2 = 1.0.94`
  (ab 1.0.95 fehlt `Span::source_file`, das anchor-syn 0.30.1 braucht) und
  `rayon = 1.10` (ab 1.11 rustc ≥ 1.80 vorausgesetzt). Workaround für IDL-Build-
  Fälle: `--skip-build`. Auf macOS zusätzlich `COPYFILE_DISABLE=1` für den
  Test-Validator. Gilt für jedes künftige Anchor-0.30.x-Setup auf einem
  aktuellen Host — vor dem nächsten Anchor-Feature direkt mitbringen, nicht neu
  entdecken.
- Money-kritisches Ranking-Pattern (zweiter Fund nach Phase 2): jede Query, die
  Gewinner/Auszahlungsreihenfolge aus einer Rank-/Score-Spalte ableitet, braucht
  einen expliziten, totalen Tiebreaker (z. B. `order by points desc,
wallet_address asc`), sonst ist Postgres' Sortierreihenfolge bei Gleichstand
  implementierungsabhängig und die Geldverteilung nicht reproduzierbar.
- "Client bestätigt eine On-Chain-Tx per Signatur-String"-Pattern (hier:
  `confirm_paid_join`, `record_claim`, `update_paid_league_state`) braucht für
  Prod echte on-chain Verifikation der Signatur (RPC-`getTransaction` + Prüfung
  von Programm/Accounts/Betrag), nicht nur Format-Validierung — Format-Validierung
  ist ausschließlich für Devnet mit inertem Flow vertretbar, weil die on-chain
  Member-PDA der eigentliche Gate für Gelder bleibt.
- Reward-Farbe im Design-System ist jetzt Grün (`--color-win-strong`/
  `--color-win-border`), nicht Gold — Casino-Assoziation bewusst vermieden.
  Farbige Flächen auf `.glass` brauchen `!bg-…`/`!border-…`, sonst frisst die
  `.glass`-Utility die Farbe (Cascade-Falle, jetzt zweimal aufgetreten, künftig
  direkt mit `!` ansetzen).

**Backlog Phase 3.1 — PFLICHT vor erstem echten Devnet-E2E-Durchlauf des
bezahlten Flows (nicht blockierend für den aktuellen Ship, weil der Flow noch
inert ist, aber vor Scharfschaltung zwingend):**

1. **[KRITISCH]** `settle-league`: sekundärer/tertiärer Tiebreaker im
   Scores-Ranking ergänzen (z. B. `points desc, wallet_address asc`) — aktuell
   nicht-deterministische Auszahlungsreihenfolge bei Punktegleichstand.
2. **[KRITISCH]** `confirm_paid_join` (bzw. eine vorgeschaltete Edge Function
   nach dem `request-league-sync`-Muster) muss die Buy-in-Tx tatsächlich
   on-chain verifizieren (Signatur existiert, richtiges Programm, richtiger
   Member-PDA, richtiger Betrag) statt nur das Signatur-FORMAT zu prüfen —
   sonst Settlement-DoS durch Fake-Member ohne echte Zahlung.
3. Lifecycle-Wiring fehlt komplett: `create_league`/`lock_league`/
   `cancel_league` haben aktuell keinen Aufrufer im Web — vor Live-Schaltung
   den UI-/Backend-Flow bauen, der bezahlte Ligen tatsächlich on-chain anlegt,
   sperrt und (im Fehlerfall) storniert.
4. Ligen mit weniger Mitgliedern als Payout-Splits sind aktuell unsettlebar
   (kein Cancel-Fallback) — vor Live-Schaltung einen Auto-Cancel-Pfad ergänzen,
   wenn die Mitgliederzahl beim Join-Deadline unter der Split-Anzahl bleibt.
5. Settling-Reconciliation: ein Retry nach einer bereits bestätigten
   on-chain-Tx kann aktuell in einen `NotLocked`-Loop laufen — Recovery-Pfad
   ergänzen, der den echten On-Chain-State vor einem Retry prüft statt blind
   erneut zu senden.

**Fortlaufende Altlasten (unverändert offen, siehe frühere Phasen):**
zeitbasierte Reveal-RLS bei Postponements, fehlendes pg_cron-Scheduling,
Seed-Season-Aktualität für end-to-end-Testbarkeit.

## Phase 4 — Social + Polish (2026-11-19)

**Entscheidung:** ✅ Ship it

**Was gut lief:**

- Die fortlaufenden Altlasten aus Phase 2/3 (previous_rank Staleness, useAutoSaveTip
  Error-Guard, timing-safe CRON_SECRET, canChange Flackern, request-league-sync Timeout)
  wurden im ersten Schritt vollständig behoben.
- `get_user_stats`, `get_dashboard_feed` und `get_user_recent_activity` bündeln komplexe
  Aggregations-Logik serverseitig in SECURITY DEFINER RPCs — das spart unzählige Client-Roundtrips
  und hält die UI-Logik schlank.
- In-App-Notifications nutzen die bestehende `notifications`-Tabelle mit Realtime-Channel
  und DB-Triggern auf `league_members` und `leagues`.
- Die `DiscoverView` schließt die Lücke für öffentliche Ligen mit Suche, Wettbewerbs-Filtern
  und direkter Unterscheidung zwischen Join-Vorschau und Direktaufruf.
