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
