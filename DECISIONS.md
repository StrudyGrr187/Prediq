# Decisions

## Phase 0 (2026-07-12)

1. **Wallet-Integration: eigener Pinia-Store statt `solana-wallets-vue`.**
   Das Vue-Community-Paket ist dünn gewartet; die offiziellen Adapter
   (`@solana/wallet-adapter-phantom`, `-solflare`) sind framework-agnostisch und
   in ~150 Zeilen sauber wrappbar. Backpack registriert sich heute via Wallet
   Standard (das Adapter-Paket ist deprecated) — Wallet-Standard-Discovery
   folgt in einer späteren Phase, Phantom + Solflare decken den MVP ab.

2. **SIWS via `signMessage` statt Wallet-`signIn`-Feature.**
   `signMessage` wird von allen Ziel-Wallets unterstützt; das native
   SIWS-`signIn` nicht einheitlich. Das Message-Format folgt trotzdem dem
   CAIP-122/SIWS-Layout, der Server baut die Message aus den Feldern selbst
   nach und verifiziert ed25519 — ein manipulierter Client kann keine fremde
   Message unterschieben. Nonces sind single-use, 5 min TTL, serverseitig
   in `auth_nonces` (service-role only).

3. **Supabase-Session-Minting: admin `generateLink(magiclink)` + `verifyOtp`.**
   Supabase hat keinen First-Class-Custom-Auth-Flow. Der bewährte Weg:
   deterministische interne E-Mail pro Wallet (`sha256(address)@wallet.prediq.internal`),
   Magiclink serverseitig erzeugen und sofort einlösen, Session-Tokens an den
   Client geben. Kein Passwort, keine echte E-Mail.

4. **SIWS-Message-Builder existiert doppelt** (`packages/shared/src/siws.ts` und
   `supabase/functions/_shared/siws.ts`), weil Edge Functions beim Deploy keine
   Workspace-Pakete bundlen. Der Shared-Test pinnt das kanonische Format; bei
   Änderungen beide Dateien anfassen.

5. **`fixtures.external_id` (API-Football-ID) ist Primary Key** — erspart
   Mapping-Tabellen beim Cron-Sync und macht Upserts idempotent.

6. **Fonts:** Clash Display + Switzer via Fontshare-CDN, Geist Mono via
   Fontsource (npm). Self-Hosting aller Fonts ist ein Performance-Task für
   Phase 4 (Lighthouse-Pass).

7. **`exactOptionalPropertyTypes` im Web-Package deaktiviert** (bleibt im Rest
   des Monorepos aktiv) — Vue-SFC-Props und einige Lib-Typen kollidieren sonst
   permanent mit dem Flag.

## Phase 1 (2026-07-13)

1. **Join/Invite über SECURITY DEFINER RPCs statt gelockerter RLS.** Die
   `leagues_select`-Policy zeigt Ligen nur Mitgliedern/Creator/öffentlichen —
   ein Nutzer mit reinem Invite-Code kann die Liga also nicht lesen und nicht
   sicher beitreten (Limit-Check bräuchte Client-Vertrauen). Vier RPCs
   (`get_league_preview`, `join_league_by_code`, `rotate_invite_code`,
   `remove_member`) kapseln die Checks server-seitig. `get_league_preview` ist
   auch für `anon` freigegeben, damit die Join-Vorschau vor dem Wallet-Connect
   lädt, und gibt nur unkritische Felder für `status in ('draft','open')` zurück.

2. **RPC-Fehler als stabile Maschinen-Codes** (`invalid_code`, `not_open`,
   `already_member`, `league_full`, `not_creator`, `cannot_remove_creator`) im
   Exception-Text. Der Client (`lib/leagues.ts`, `LeagueError`) mappt sie auf
   deutsche Copy — so bleibt die UI-Sprache an einer Stelle und die Views können
   auf Codes verzweigen (z. B. `already_member` → direkt zur Liga).

3. **Scoring-Presets.** `Klassisch` 4/3/2 (Kicktipp-Standard). `Nur Sieger`
   2/2/2 — alle Treffer-Arten gleich viele Punkte, dadurch zählt praktisch nur
   die richtige Tendenz (exaktes Ergebnis/Tordifferenz bringen keinen Bonus);
   Label „Tendenz zählt". `Risiko` 6/2/1 — hoher Bonus fürs exakte Ergebnis,
   wenig für die bloße Tendenz. Presets liegen als Konstanten in
   `packages/shared` (`SCORING_PRESETS`), inkl. `presetKeyFor`/`presetLabelFor`
   zur Rückabbildung eines Rulesets auf ein Label (sonst „Anpassen").

4. **Neue Ligen starten direkt mit `status = 'open'`** (nicht `draft`). Draft ist
   für einen späteren Entwurfs-Flow reserviert; in Phase 1 ist eine erstellte
   Liga sofort beitrittsbereit.

5. **`payout_splits` bleibt Default 50/30/20 und ist in Phase 1 nicht editierbar**
   (Free League, Buy-in fix 0). Wird als Info angezeigt, nicht als Formularfeld.

6. **Fokus-Flows (`/ligen/neu`, `/join/:code`) rendern ohne App-Shell** via
   `route.meta.layout === 'bare'` in `App.vue` — der Wizard bekommt seine eigene
   schlanke Top-Leiste, die Join-Seite ist bewusst chrome-frei und ohne Login
   erreichbar.

7. **Eine zentrale `LeagueCard`** trägt Wizard-Vorschau, Erfolgs-Screen, Grid und
   Join-Preview; `Btn` ersetzt die vorher dupllizierten Button-Styles. Reads
   laufen über TanStack Query (`composables/useLeagues.ts`, Query-Keys +
   `invalidate` nach Mutationen), Pinia bleibt für Auth/Wallet.

## Phase 2 (2026-07-13)

1. **Gewertet wird immer der 90-Minuten-Stand (Vollzeit).** Bei `AET`/`PEN`
   zählt `score.fulltime` aus API-Football, nicht der Aggregat-Score inkl.
   Verlängerung/Elfmeter. `postponed` und `cancelled` (inkl. `ABD`/`AWD`/`WO`)
   werden **nicht** gewertet — ihre Tipps bleiben ungewertet, bis das Spiel als
   `finished` mit Ergebnis kommt (verlegte Spiele öffnen automatisch wieder,
   sobald der Status zurück auf `scheduled` mit Zukunfts-Kickoff steht).

2. **Scoring-Engine als pure, dependency-freie Funktionen** in
   `packages/shared/src/scoring.ts`, 100 % Vitest-Coverage (v8, Threshold in
   `packages/shared/vitest.config.ts`). Der Scoring-Cron kann keine
   Workspace-Pakete importieren → wortgleiche Kopie in
   `supabase/functions/_shared/scoring.ts`, an die kanonische Version gepinnt
   durch `__tests__/scoring-parity.test.ts` (schlägt bei Drift fehl — schützt
   den Geld-Pfad). Gleiche Doppelung-Regel wie bei `siws.ts`.

3. **Kicktipp-Kaskade** (nur höchste Stufe zählt): exact → goal_diff → tendency.
   `goal_diff` **nur bei Nicht-Remis** — ein falsch getipptes Remis (z. B.
   1:1 statt 2:2) fällt auf tendency zurück, weil die Differenz eines Remis
   immer 0 ist. Punkte-Gewichte kommen aus `leagues.scoring_ruleset`.

4. **Scoring ist deterministisch + idempotent:** jeder Cron-Lauf berechnet jeden
   Mitglieds-Score komplett neu aus `predictions` + `fixtures.result` (nie
   inkrementell). Geschrieben wird gebündelt pro Liga und nur für **geänderte**
   Zeilen (Realtime-Fanout bleibt ruhig). `previous_rank` liefert das ▲/▼-Delta,
   `predicted_count` unterscheidet „0 Punkte, getippt" von „noch nicht getippt".

5. **Zentraler Fixture-Sync pro Competition, nicht pro Liga.** Ligen
   referenzieren nur `(competition_id, season)`; viele Ligen teilen sich einen
   Sync. Rate-Limit-Strategie gegen das API-Football-Free-Kontingent
   (~100 req/Tag): `schedule`-Modus max. alle 12 h pro Competition,
   `results`-Modus ruft die API nur, wenn ein Spiel im Fenster
   (Kickoff−30 min … Kickoff+3 h) liegt (`competition_syncs` als Bookkeeping).

6. **Prediction-Writes ausschließlich über `upsert_prediction` (SECURITY
   DEFINER).** Die Phase-0-Policies `predictions_insert_own`/`_update_own`
   wurden gedroppt (sie prüften Membership + Kickoff, aber nicht, ob das Fixture
   überhaupt zum gebundenen Wettbewerb der Liga gehört). Die RPC erzwingt
   Membership, Competition-Bindung, Fixture-Zugehörigkeit und den Kickoff-Lock
   server-seitig (nie Client-Zeit). Fehler als stabile Codes
   (`not_member` | `league_not_bound` | `fixture_not_in_league` | `locked` …),
   die der Client auf deutsche Copy mappt.

7. **Sync + Scoring-Cron durch `CRON_SECRET`-Header (`x-cron-secret`)
   geschützt** statt öffentlicher Edge Functions — nur der Scheduler (oder ein
   Admin mit dem Secret) darf sie auslösen. Kein Missbrauch von außen, kein
   Verbrauch des API-Kontingents durch Dritte.

8. **Match-Card-Tipps ohne Absenden-Button:** Debounced Auto-Save (~600 ms,
   optimistisch), der `SaveIndicator` ist der einzige Feedback-Kanal und
   spiegelt idle/dirty/saving/saved/error ehrlich. Ein einziger geteilter
   1-Sekunden-Ticker (`useCountdown`) versorgt alle Countdowns der Seite.

## Phase 2 — Nachtrag: Wettbewerb-Zuordnung (2026-07-13)

1. **Katalogtabelle `competitions` als Single Source.** Eine Tabelle liefert
   gleichzeitig (a) die Whitelist für die Bind-RPC, (b) die Datenquelle des
   Pickers und (c) das Season-Mapping (`season_api` → API-Football `?season=`,
   `season_label` → UI „2026/27"). Public-read nur für `authenticated` (RLS
   `using(true)`); Writes ausschließlich service_role. Seed: Bundesliga (78), 2. Bundesliga (79), Premier League (39), La Liga (140), Serie A (135),
   Champions League (2), Logos via `media.api-sports.io`. Season devnet-weit auf
   `2024`/`2024/25` gepinnt: Der API-Football-**Free-Plan liefert nur die
   Saisons 2022–2024** (live verifiziert 2026-07-13) — mit 2024 ist der
   komplette Sync-/Scoring-Pfad mit echten Ergebnissen testbar. Der Tipp-Flow
   (zukünftige Anstöße) braucht entweder einen bezahlten Plan (dann hier
   zentral auf die laufende Saison umstellen) oder lokale Test-Fixtures.

2. **Whitelist auch am Creation-Pfad per FK.** `leagues.competition_id` bekommt
   eine FK auf `competitions.competition_id`. Damit schlägt schon der direkte
   Insert einer unbekannten Competition fehl (nicht erst die Rebind-RPC) — die
   Whitelist gilt für Erstellung UND Änderung. `NULL` = „nicht zugeordnet".
   Der Insert-Pfad (`createLeague`) übernimmt `season` aus dem gewählten
   Katalog-Eintrag, es gibt kein Freitext-`season`-Feld mehr.

3. **Binden/Umbinden nur via `set_league_competition` (SECURITY DEFINER).**
   Keine UPDATE-Policy auf `leagues` für diesen Zweck. Guard: auth → Creator
   (`not_creator`) → Competition muss aktiv im Katalog sein
   (`unknown_competition`) → **Rebind-Lock:** Erstbindung (competition_id IS
   NULL) immer erlaubt, Wechsel auf eine ANDERE Competition nur bei 0
   Predictions in der Liga (`has_predictions`); Re-Select derselben Competition
   ist ein idempotenter No-op. `season` wird immer aus dem Katalog gesetzt, nie
   vom Client übernommen. Der Lock gilt serverseitig UND in der UI (kein
   „Ändern"-Button, stattdessen Caption, sobald Tipps existieren).

4. **Sync-Anstoß über dünne Edge Function `request-league-sync`.** Der Client
   ruft NIE `sync-fixtures` direkt (CRON_SECRET ist server-only). Die neue
   Function verifiziert das User-JWT + Liga-Creator und ruft dann intern
   `sync-fixtures` (mode `schedule`, nur diese competition+season) mit dem
   server-gehaltenen CRON_SECRET auf (Service-Role-Bearer erfüllt das
   Functions-Gateway, `x-cron-secret` den eigenen Guard von sync-fixtures). Der
   bestehende 12h-Throttle deckelt Missbrauch. Der Sync ist best-effort: die
   Bindung selbst ist die harte Zusage, der Spielplan kommt per Trigger, sonst
   spätestens per Cron.

5. **Wartezustand aus `competition_syncs` via `league_binding_status`-RPC.**
   `competition_syncs` ist service_role-only; die member-gegatete SECURITY-
   DEFINER-RPC ist der einzige Client-Lesepfad. Ein gebundener Zustand mit
   `schedule_synced_at IS NULL` = Schedule-Pull noch nicht durch → Matchday
   zeigt „Spielplan wird geladen …" (Badge + 3 staggered Dots + Skeletons) und
   pollt die fixtures alle 30 s. Sobald `schedule_synced_at` gesetzt ist (auch
   bei Fehler) und weiterhin 0 Fixtures → statischer Empty-State. Die RPC
   liefert zusätzlich `has_predictions` für den Rebind-Lock in der UI.
