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

## Phase 3 — On-Chain-Preispool (2026-07-14)

**Devnet only. Kein Mainnet-Deploy ohne externes Audit + Rechtsprüfung.**

1. **USDC-Mint (Devnet):** Circle-Devnet-USDC
   `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` ist der Default in `.env`
   (`VITE_USDC_MINT` / `POOL_PROGRAM_ID`) und in `Anchor.toml` dokumentiert.
   Überschreibbar für lokale Tests mit eigenem Mint. **Wichtig:** `buy_in_lamports`
   in der DB speichert USDC-Base-Units (6 Decimals), NICHT SOL-Lamports — die UI
   rendert ausschließlich über `formatUsdc(baseUnits)` (nie Base-Units sichtbar).

2. **Programm rechnet Beträge selbst.** `settle_league` bekommt von der
   `settlement_authority` NUR die Rangfolge (Winner-Pubkeys, beste zuerst). Die
   Auszahlung ist on-chain `floor(total_pool × split_bps / 10000)` mit
   Checked-Math; der Rundungsrest geht deterministisch an Platz 1. Splits-Summe
   == 10000 bps wird bei `create_league` erzwungen. Eine kompromittierte
   Authority kann Gewinner bestimmen, aber niemals einen beliebigen Betrag
   auszahlen. Die Off-Chain-Spiegelung (`computePayouts` in `@prediq/shared`) ist
   byte-genau identisch und per Test gegen `sum == total_pool` gepinnt.

3. **Claim-Muster statt Push.** `settle_league` schreibt nur `claimable_amount`
   in die Member-PDAs; Gewinner holen selbst ab (`claim_winnings`, eigene
   ATA-Rent via `init_if_needed`). Refund analog (`cancel_league` →
   `claim_refund`, exakter Buy-in). Grund: kein Massen-Transfer in einer Tx
   (Compute-Limit), keine Push-Fehler auf fehlende ATAs, Gewinner trägt die Rent.

4. **State-Enum on-chain** `Open | Locked | Settled | Cancelled`, Guard in jeder
   Instruktion. Nie settled UND cancelled. `join` nur in Open + vor
   `join_deadline`; Winner-Claim nur in Settled; Refund-Claim nur in Cancelled.

5. **Authority-/Trust-Modell.** Zentrale Backend-Authority (MVP), die
   `create_league` **mitsigniert** (bindet eine On-Chain-Liga an die Plattform —
   eine mit gefälschter Authority erstellte Liga wird schlicht nie abgerechnet)
   und `lock`/`settle`/`cancel` signiert. Ehrlich im UI kommuniziert
   („Auszahlung wird von Prediq bestätigt"). Dezentrale/Oracle-Settlement ist
   Post-MVP.

6. **DB folgt der Chain.** Bei bezahlten Ligen KEIN optimistischer Join: das
   BuyInSheet bleibt über `confirming` offen und schreibt die Membership erst
   nach bestätigter Buy-in-Tx (`confirm_paid_join`, tx_signature persistiert,
   Format geprüft, FOR-UPDATE-Lock gegen Member-Limit-Race). Der freie
   Join-Flow bleibt 1:1 unverändert; `join_league_by_code` lehnt bezahlte Ligen
   jetzt mit `paid_league` ab. Claims werden nach Bestätigung via `record_claim`
   (set-once, idempotent auf dieselbe Tx) gespiegelt. Status `settling→settled`
   nur durch die service-role Edge Function `settle-league`.

7. **`settle-league` Edge Function.** Server-only Authority-Keypair
   (`SETTLEMENT_AUTHORITY_SECRET`), timing-safe Secret-Vergleich
   (`x-settle-secret` via `_shared/secret.ts`, SHA-256 + `timingSafeEqual`),
   idempotent (bereits `settled` → No-op), Zod-validiert. Settlement-Grundlage:
   finales `scores`-Ranking (Winner werden serverseitig abgeleitet, nie vom
   Aufrufer). Guard „alle gewerteten Fixtures final": kein Settlement, solange
   ein Fixture der Competition+Season noch `scheduled`/`live`/`postponed` ist.
   Die settle-Instruktion wird in Deno von Hand gebaut (Discriminator + Borsh),
   ohne Anchor-Runtime.

8. **Web-Client ohne generierte IDL.** `apps/web/src/lib/pool.ts` baut die
   Instruktionen von Hand (Anchor-Discriminator `sha256("global:<ix>")[..8]` +
   Borsh) und dekodiert die League-/Member-Accounts per DataView — kein
   Anchor-Runtime im Bundle. Discriminators + Account-Layout sind gegen
   `programs/league_pool/src/lib.rs` gepinnt; nach `anchor build` gegen die
   generierte IDL zu verifizieren. Die Program-ID
   (`GTiYr57XKqZaptN4m67CnSq2FGuLHhJVdGTDhcwvW5Nq`) ist die aktuelle Devnet-
   Deploy-ID und stammt aus dem committeten
   `target/deploy`-Keypair und ist über `declare_id!`, `Anchor.toml` und
   `.env.example` konsistent gehalten. `packages/contracts/Cargo.lock` ist für
   reproduzierbare Builds committet und pinnt `proc-macro2 = 1.0.95`; der
   Deploy-Build nutzt `anchor build --no-idl`, weil anchor-syn 0.30.1 für die
   IDL-Generierung `Span::source_file` erwartet. Dazu kommt `rayon = 1.10`
   (ab 1.11 rustc ≥ 1.80). `anchor test`
   läuft mit **20 grünen Tests** (2 Happy-Paths + alle 12 Angriffsfälle inkl.
   Subcases + Deadline/League-Full-Guards); auf macOS `COPYFILE_DISABLE=1` für
   den Test-Validator. Details + Host-rustc-Constraint in packages/contracts/README.md.

9. **Reward-Farbe GRÜN, nie Gold/Casino.** Neue Tokens `--color-win-strong`
   (0.16) + `--color-win-border` (0.35). Farbige Flächen auf `.glass` nutzen
   `!bg-…`/`!border-…` (sonst frisst `.glass` die Farbe — Cascade-Learning).
   Vier neue Komponenten: `BuyInSheet`, `PoolPanel`, `ClaimBanner`,
   `LeagueStatusBadge` (Badge nur für bezahlte Ligen; Nicht-Gewinner bei settled
   ruhig „Diesmal kein Gewinn", keine Loss-Farbe).

**Bewusst NICHT umgesetzt (Scope-Grenzen):**

- **Kein Rake/Gebühr** — 100 % des Pools gehen an die Gewinner.
- **Kein Multi-Token** — nur ein Mint (USDC) pro Liga.
- **Kein Leave-with-Refund** während Open — wer zahlt, ist dabei (Cancel ist der
  einzige Rückzahlungspfad).
- **Kein On-Chain-Dispute** — Settlement ist autoritativ (zentrale Authority).
- **Kein Vault-Close/Rent-Reclaim** — es gibt keine Close-Instruktion, ein Vault
  kann nie mit Restguthaben geschlossen werden (Rundungsrest geht an Platz 1, der
  Pool wird durch Claims exakt auf 0 geleert).

**Bekannte offene Härtungspunkte (Devnet-vertretbar, für Prod nachziehen):**

- `confirm_paid_join` prüft das Tx-Signatur-Format + Guards, verifiziert die Tx
  aber (noch) nicht on-chain. Der on-chain Member-PDA bleibt der harte Gate für
  Claims — eine DB-Membership ohne Zahlung kann nur das Leaderboard verunreinigen,
  keine Gelder bewegen. Härtung: dünne Edge Function, die den Member-PDA vor dem
  RPC-Call verifiziert (Muster wie `request-league-sync`).
- Der `create_league`-Flow (Authority-Co-Signatur) ist im Web noch nicht als
  UI-Flow gebaut — Erstellung bezahlter Ligen erfolgt vorerst über einen
  Backend-/Skript-Pfad; die On-Chain-Instruktion + Tests existieren vollständig.

## Phase 3.1 — Bezahlter Flow scharfgeschaltet (Devnet)

10. **Create mit Doppelsignatur + Verify-before-Sign.** Bezahlte Ligen entstehen
    on-chain nur, wenn die Settlement-Authority `create_league` mit-signiert. Der
    Client baut die Tx (feePayer = Ersteller, frischer Blockhash unmittelbar vor
    Co-Sign), die Edge Function `cosign-create-league` VERIFIZIERT byte-genau
    (genau eine create_league-Ix ans richtige Programm; league_id-Seed, buy_in,
    payout_splits, max_members, join_deadline == DB-Draft; feePayer == Ersteller
    == JWT-Wallet; Authority-Slot == unsere Authority; League-PDA deterministisch)
    und fügt DANN `partialSign(authority)` an. Der Authority-Key liegt AUSSCHLIESS-
    LICH in der Edge Function, nie im Browser; blind signiert wird nie. Danach
    Wallet-Signatur → senden → `confirm_league_created` (RPC) flippt draft→open +
    setzt on_chain_address.

11. **PDA-Seed ist Truth, on_chain_address nur Flag.** Alle geld-relevanten
    Ableitungen (verify-paid-join, settle-league, lifecycle) leiten die League-
    /Member-PDA DETERMINISTISCH aus der league_id ab, nie aus der gespeicherten
    on_chain_address. Ein BEFORE-INSERT-Guard (`enforce_paid_league_draft`) zwingt
    jede bezahlte Liga beim Insert auf `draft` + `on_chain_address=null`; nur
    `confirm_league_created` (creator-only, SECURITY DEFINER) darf verknüpfen +
    öffnen. Eine gefälschte Adresse schadet damit nur der eigenen Liga.

12. **Creator zahlt selbst (kein Auto-Member bei Paid).** Der
    `add_creator_as_member`-Trigger legt bei bezahlten Ligen KEINE Membership an —
    der Ersteller zahlt wie alle anderen on-chain in den Pool. Grund: ein
    DB-Member ohne on-chain Member-PDA würde `settle_league` für die ganze Liga
    brechen (Fake-Member-DoS-Klasse aus den Learnings).

13. **On-Chain-Verifikation des Beitritts.** `verify-paid-join` liest die
    kanonische Member-PDA `[league(id), Wallet]` und prüft Existenz + Owner +
    exakter buy_in, BEVOR `confirm_paid_join` (unter dem User-JWT, auth.uid()
    intakt) die DB-Membership schreibt. Member-PDA-Existenz ist der harte Gate,
    nicht das Tx-Format — das Regex in der RPC bleibt nur billige Zweitschranke.

14. **Deterministischer Tiebreaker beim Settlement.** Die Gewinner-Rangfolge
    kommt aus `get_settlement_winners` (SECURITY DEFINER, service-role only) mit
    TOTALER Ordnung `points desc, wallet_address asc` — der Join auf users liegt
    in SQL, weil PostgREST nicht zuverlässig auf eine Fremdspalte sortiert. Ein
    Gleichstand, der die Auszahlungsgrenze überspannt, wird durch `wallet_address
asc` reproduzierbar aufgelöst.

15. **Cancel-Fallback + Reconciliation.** settle-league liest VOR dem Senden den
    on-chain State: bereits Settled/Cancelled → nur DB nachziehen (kein
    NotLocked-Loop). member_count < payout_splits.length → `cancel_league` statt
    settle (sonst unsettlebar), alle holen ihren Einsatz zurück. Lock/Cancel
    laufen über die authority-signierte `league-lifecycle`-Function (creator-JWT
    prüft Ownership, Tx-Builder serverseitig); der Dev-Settle-Trigger geht über
    das dünne `request-settle` (Muster wie request-league-sync, SETTLE_SECRET
    bleibt serverseitig).

16. **Solo-Dev-Testpfad.** Eigener 6-Dezimal-Test-Mint via `VITE_USDC_MINT`
    (lokales Keypair = Mint-Authority) + `scripts/devnet-setup.mjs`
    (gen-authority / create-mint / fund). Authority-Secret nur in der Functions-
    .env (`SETTLEMENT_AUTHORITY_SECRET`), Pubkey als `VITE_SETTLEMENT_AUTHORITY`.
    `VITE_DEV_LIFECYCLE=true` blendet das technische Dev-Panel ein. Schritt-für-
    Schritt in packages/contracts/README.md.

**Buy-in-Grenzen:** min 0,50 USDC (500000 Base Units), max 1000 USDC
(1_000_000_000), 6 Dezimalen. Payout fix 50/30/20 (`DEFAULT_PAYOUT_SPLITS`),
daher bezahlte Ligen ≥ 3 Plätze. Single Source in
`packages/shared/src/schemas/pool.ts`.

## Phase 4 — Social + Polish (2026-11-19)

1. **Hardening & Timing-Safe Secrets**:
   - `CRON_SECRET`-Header-Prüfung nutzt `secretMatches` (SHA-256 + `timingSafeEqual`)
     in allen Cron-Functions (`sync-fixtures`, `score-leagues`), analog zu `SETTLE_SECRET`.
   - `previous_rank`-Staleness behoben: Wenn sich mindestens ein Score ändert,
     schreibt `score-leagues` alle Zeilen der Liga neu, damit Positions-Deltas für
     stabile Plätze nicht einfrieren. Bleibt alles unverändert, erfolgt kein Write.
   - `useAutoSaveTip` schützt auch den `error`-Zustand gegen Überschreiben durch
     Hintergrund-Refetches.
   - `request-league-sync` hat einen 15s-Timeout via `AbortSignal.timeout(15_000)`
     mit sauberem 504-Fehlercode.
   - `LeagueDetailView`: `bindingPending`-Skelett verhindert Flackern beim
     Laden des Rebind-Status.

2. **User-Stats & Activity-Feed als SECURITY DEFINER RPCs**:
   - `get_user_stats`: Aggregiert ligübergreifend Punkte, Treffer (Exakt, Differenz, Tendenz),
     beste Platzierung, aktive Ligen, offene ungetippte Spiele und kumulierten Preispool.
   - `get_dashboard_feed`: Liefert anstehende Spiele aus allen aktiven Ligen des Nutzers
     inklusive eigenem Tipp-Status und Countdown.
   - `get_user_recent_activity`: Liefert beendete Spiele mit Auswertung, Treffer-Kategorie
     und erreichten Punkten für die Tipp-Historie.
   - `update_username`: Atomarer Update-Pfad mit Längen-, Zeichen- und Uniqueness-Validierung.

3. **In-App Notifications**:
   - Realtime-Streaming via Supabase `supabase_realtime` auf `public.notifications`.
   - DB-Trigger benachrichtigen Liga-Ersteller bei neuen Mitgliedern und alle Mitglieder
     bei Statusänderungen (`live`, `settled`, `cancelled`).
   - `NotificationBell` in der AppShell mit Zähler-Badge, relativer Zeitanzeige,
     Deep-Links zur Liga und `mark_all_notifications_read`-RPC.

4. **Discover & Public Leagues**:
   - `DiscoverView` mit Live-Suche, Wettbewerbs-Filter und Typ-Filter (Alle / Kostenlos / Mit Einsatz).
   - Intelligente Weiterleitung: Bestehende Mitglieder springen direkt in `/ligen/:id`
     (gekennzeichnet mit „Dabei"-Badge), Nicht-Mitglieder zur Join-Vorschau `/join/:code`.

## Phase 7 — Hybrid-Wallet, Testnet-Betrieb, Admin (2026-12-03)

Architektur im Detail: `docs/HYBRID-WALLET.md`. Mit Codex in drei Runden abgestimmt.

1. **Guthaben off-chain, Ein- und Auszahlung on-chain.** Ein Double-Entry-Ledger in Postgres
   (append-only, `ledger_post` als einziger Schreibweg, Idempotency-Key + Payload-Hash) hält
   alle Guthaben. Buy-ins, Gewinne und Rückzahlungen sind dadurch sofort da, ohne Signatur und
   ohne Gebühren. Begründung: Das ist die Nutzererfahrung, die Spieler von großen Plattformen
   kennen. Das Anchor-Escrow bleibt als Legacy-Pfad (`custody = 'onchain'`), neue Ligen sind
   per `onchain_leagues_enabled = false` abgeschaltet.
2. **Eigener Test-Mint TUSDC statt Circle-Devnet-USDC.** Wir brauchen die Mint-Authority für
   die 1-Mio.-Float der Treasury und für `pnpm testnet:fund` (Einzahlungstests mit beliebigen
   Wallets). Das Test-Guthaben aus der App (Faucet) ist dagegen eine reine Ledger-Gutschrift
   gegen das Konto `faucet`. Die Solvenzprüfung zählt es trotzdem voll als Verbindlichkeit,
   denn es lässt sich auszahlen und geht dann aus der Float (Codex schlug Abziehen vor,
   abgelehnt: das würde eine echte Lücke verdecken).
3. **Eine Kontoidentität.** Die Supabase-User-ID ist das Konto. Google, Magic Link und SIWS
   sind nur Anmeldewege. `wallet_address` ist nullable, unique und nach dem ersten Setzen
   unveränderlich. Konten werden nicht automatisch zusammengeführt (`wallet_taken`).
4. **Magic Link mit PKCE** über `/auth/callback`; der Zielpfad liegt in sessionStorage
   (`prediq.auth.next`), damit Einladungslinks nach dem Login weiterführen. Mails sind deutsch
   (`supabase/templates/`). Google ist vorbereitet, lokal aber aus (braucht Client-ID/Secret).
5. **Ledger-Ligen haben einen Spieltag-Zeitraum** (`matchday_from`/`matchday_to`). Der
   Ersteller zahlt seinen Einsatz beim Erstellen. Lock zum ersten Anpfiff im Zeitraum; hat die
   Liga dann weniger Mitglieder als Gewinnränge, wird sie storniert und erstattet. Settlement
   läuft in SQL hinter einem Frische-Gate: `scored_at` muss nach der letzten Ergebnisänderung
   liegen, sonst würde mit alten Punkten ausgezahlt. Payout `floor(pool × bps / 10000)`, Rest an
   Platz 1, identisch zu `computePayouts`.
6. **Einzahlung:** eine abgeleitete Deposit-Adresse pro Nutzer (HMAC aus
   `DEPOSIT_MASTER_SECRET`, nur der Pubkey liegt in der DB). Der Sweep wird **vor** dem Senden
   gespeichert und erst nach `finalized` gutgeschrieben (Key `deposit:<sweep_sig>`).
   Nur fürs Testnet vertretbar, Produktion braucht KMS/MPC.
7. **Auszahlung als Zustandsautomat** `held → approved → signed → submitted → settled`
   (plus `rejected`, `cancelled`, `failed` mit Pflicht-Rückbuchung). Bis 50 USDC automatisch
   freigegeben, darüber entscheidet ein Admin. 500 USDC pro 24 Std. Raw-Tx wird gespeichert,
   ein Neustart sendet dieselbe Transaktion erneut statt eine zweite zu bauen.
8. **Gesperrte Konten** (`frozen_at`) können kein Test-Guthaben holen, keiner Liga beitreten,
   keine erstellen und nicht auszahlen. Tipps in laufenden Ligen bleiben erhalten.
9. **Admin-Zugang:** Tabelle `admin_users` (nur `service_role` schreibt, Bootstrap per
   `pnpm testnet:setup --admin <email>`). Nicht-Admins bekommen auf `/admin` die 404-Seite, nicht
   „kein Zugriff" — das Panel soll nicht auffindbar sein. Jede Admin-RPC prüft **als Erstes**
   `assert_admin()`, noch vor Zeilen-Locks, und schreibt ins append-only `admin_audit_log`.
   Ablehnen, Korrigieren, Sperren, Absagen und Config-Änderungen brauchen eine Begründung.
10. **Simulierte Spiele** im Wettbewerb 9001 „Prediq Testliga" mit fiktiven Teams, Fixture-IDs
    ab 9 000 000 000 (keine Kollision mit API-Football). Der Wettbewerb steht in der Auswahl
    ganz oben. Admins können anpfeifen, Ergebnisse setzen und Spieltage beenden; ein kompletter
    Liga-Zyklus dauert so wenige Minuten statt einer Woche.
11. **Scheduler:** ein `pg_cron`-Job pro Domäne, Edge Functions per `pg_net` mit
    `x-cron-secret`; Functions-URL und Secret liegen in Supabase Vault. Leases in `job_runs`
    verhindern überlappende Läufe, `health` liefert 200/503 für Uptime-Monitore.
12. **Bugfix ATA-Program-ID:** `_shared/custody.ts` hatte eine ungültige Associated-Token-
    Program-ID, `health` und `deposit-scan` stürzten mit „Invalid public key input" ab. Die IDs
    sind jetzt per Test gepinnt (`custody-constants.test.ts`).
13. **Kein Fremd-Branding.** Prediq bleibt eigenständig, auch wenn das Projekt als Pitch an
    eine Plattform geht. Der realistische Weg ist B2B: Prediq als Spiel-Anbieter am Wallet und
    an der Lizenz eines Operators (Seamless-Wallet-API).
14. **Codex-Review in zwei Runden** (read-only, jede Aussage gegen den Code geprüft):
    - Behoben: Deposit-Betrag lief durch JS-`Number` (jetzt Dezimal-String), Deposit-Adresse
      wurde ohne bestätigtes Token-Konto ausgegeben, Idempotency-Hash ohne Metadaten (jetzt mit
      Metadaten, `user_id`, `league_id`; der Actor bleibt bewusst draußen), `get_user_stats`
      lieferte fremde Statistiken, Solvenz-Check über JSON-Number (jetzt
      `total_liabilities_units` als String).
    - Abgelehnt: Faucet-Guthaben von der Solvenz abziehen (siehe Punkt 2).
    - Eigener Fund: Die Ablauf-Prüfung fragte erst den Signatur-Status, dann die Blockhöhe.
      Eine Transaktion, die genau dazwischen landet, wäre als abgelaufen storniert worden — bei
      Auszahlungen doppelt bezahlt, bei Einzahlungen nie gutgeschrieben. Jetzt Höhe zuerst.
15. **Ligen ohne gespieltes Spiel werden erstattet.** Sind alle Spiele im Zeitraum abgesagt,
    storniert das Settlement die Liga und zahlt alle Einsätze zurück, statt den Pool nach 0
    Punkten per Tie-Break (Anzahl Tipps) zu verteilen.
16. **Geld-SQL ist getestet:** `supabase/tests/ledger.test.sql`, 67 pgTAP-Tests (`pnpm test:db`)
    für Ledger-Regeln, Faucet, Ligen (Beitritt, Refund, Lock, Settlement inkl. Rundung,
    Storno), Ein- und Auszahlungen und Admin-Gate. Ein Mutationstest hat bestätigt, dass die
    Suite eine Regression im Idempotency-Hash erkennt. Offen: Worker-Pfade gegen ein
    gemocktes RPC testen und die Suite in CI laufen lassen.
17. **Browser-E2E-Lauf (2026-12-04), Funde behoben.** Drei Konten (zwei neue per
    E-Mail-Link, ein Admin), echte Devnet-Ein- und -Auszahlungen, eine abgerechnete und eine
    abgesagte Liga. Gefunden und behoben:
    - „Meine Ligen“ las jede öffentliche Liga mit (RLS erlaubt das Lesen). Dadurch galt in
      „Entdecken“ jede öffentliche Liga als schon beigetreten. Jetzt explizit Mitgliedschaft
      oder Ersteller — in einer Abfrage: `league_members` ist zweimal eingebettet (`members`
      vollständig, `me` auf den Nutzer gefiltert) plus `or(creator_id.eq.…,me.not.is.null)`.
      Keine ID-Liste in der URL, die mit der Zahl der Ligen wächst (Codex-Fund).
    - Spielstände und Liga-Status luden nie nach (Realtime gibt es nur für Punkte). Spiele
      pollen jetzt alle 20 s, solange etwas angepfiffen ist, sonst kurz nach dem nächsten
      Anpfiff; Ligen mit Einsatz pollen, solange sie offen sind oder laufen.
    - Benachrichtigungen zeigten den rohen Status („ist jetzt settled“); Beitritte hießen
      „Neues Mitglied“ statt „Spieler ab12“ wie in der Tabelle (Migration `…08_e2e_fixes`).
    - Statistik: „Bester Rang“ ignoriert abgesagte Ligen, „Offene Tipps“ zählt nur Spiele im
      Spieltag-Zeitraum der Liga.
    - SIWS: `SITE_DOMAIN` darf eine Komma-Liste sein (lokal `localhost:5173,127.0.0.1:5173`),
      weil Vite `localhost` anzeigt, die Doku aber `127.0.0.1` nutzt. Die URI muss weiter
      genau den signierten Host nennen. Produktion: genau ein Host.
    - Google-Button erscheint nur, wenn der Provider aktiv ist (`/auth/v1/settings`) —
      sonst landete man auf einer rohen JSON-Fehlerseite. Schlägt die Abfrage fehl, gilt
      „unbekannt“ (Button aus) und das Anmeldefenster fragt beim Öffnen erneut (Codex-Fund).
    - Gäste auf einer Liga-Seite feuerten zwei 401-Abfragen und sahen „Liga nicht
      gefunden“. Jetzt laufen die Abfragen erst nach der Anmeldung, Gäste sehen einen
      Anmelde-Hinweis.
    - Kleinkram: Spieltag-Kopfzeile ragte in die Seitenleiste, Karten sagten „Noch keine
      Mitglieder“ trotz Mitgliedern, „1 Plätze“, abgelaufene Einladung hieß „Tippfehler?“
      (Mitglieder werden jetzt zur Liga geleitet), Admin zeigte Rohwerte (`payout`,
      `settled`, „email“ für Wallet-Konten, „1 Ligen“), und der Dialog verschwieg, dass der
      Nutzer die Begründung einer Korrektur im Verlauf sieht.
    - Profil hieß „Anonymer Tipper“, die Seitenleiste „Spieler ab12“ (jetzt überall
      `displayName`); Gäste sahen „Alle Spiele getippt“; abgesagte Ligen zeigten „Platz 1“;
      ein Auszahlungsfehler blieb stehen, nachdem Betrag oder Adresse geändert wurden.
    - Kontowechsel im selben Tab (Wallet-Login ohne Neuladen) zeigte bis zu 30 s die
      zwischengespeicherten Daten des vorherigen Kontos — Query-Keys enthalten keine
      User-ID und niemand leerte den Cache (Codex-Fund, älter als dieser Lauf). Jetzt
      `queryClient.resetQueries()` bei jedem Identitätswechsel der Sitzung
      (`onAuthStateChange`), nicht des Profils: `signOut()` leert das Profil, solange das
      alte Token noch gilt — ein Reset dort lud die Daten mit dem alten Token neu (im
      Browser nachgewiesen und behoben). `enabled: false` als Literal wird jetzt respektiert.
    - Bewusst nicht geändert (Codex-Einwand): „Offene Tipps“ zählt bei Ligen ohne
      Spieltag-Zeitraum die ganze Saison — `leagues_range_order` erzwingt beide Grenzen
      oder keine, und ohne Grenzen gilt die Liga die ganze Saison (wie die Tipp-Prüfung).
18. **`pg_net` per Migration (`20261205000001_pg_net.sql`).** Die Cron-Jobs rufen Edge
    Functions über `pg_net` auf. Lokal ist die Erweiterung immer an, ein frisches
    Cloud-Projekt hat sie nicht — die Jobs wären dort still gescheitert. Die Migration
    legt sie im Schema `extensions` an wie der lokale Stack; lokal ändert sie nichts.
19. **Erstes Cloud-Deployment (2026-12-05): Supabase `zahkvpzvnsbyyiuknopc`, Cloudflare Pages
    `prediq.pages.dev`.**
    - Der Produktions-Build stürzte beim Laden ab (`setting 'byteLength'`): `manualChunks`
      verteilte CJS-Pakete (buffer, base64-js, bn.js) auf `vendor` und `solana`, die sich
      gegenseitig importierten. Jetzt liegt aller Fremdcode in einem `vendor`-Chunk. Der
      Dev-Server zeigt solche Fehler nie — Produktions-Builds werden vor dem Deploy im
      Browser geprüft (`vite preview`).
    - `core_schema` ruft `extensions.gen_random_bytes` schema-qualifiziert auf: Die CLI spielt
      Migrationen über eine temporäre Login-Rolle ohne `extensions` im Suchpfad ein.
    - Pages als Direct Upload (klassisches Pages, `wrangler pages deploy`), kein
      Git-Anschluss: Automatische Deploys kommen über GitHub Actions.
    - Mail-Vorlagen und eigene Absender gibt es im Free-Plan nur mit eigenem SMTP. Ohne ihn
      erreichen Login-Links nur Mitglieder der Supabase-Organisation; Fremde melden sich per
      Google an.
20. **Startseite für Gäste und Absage-Hinweise (2026-12-06).**
    - `/` zeigt Gästen eine Startseite (`LandingView`), Angemeldeten wie bisher die Übersicht
      (`HomeView` entscheidet nach `auth.ready`; beide asynchron geladen, damit Gäste den
      Dashboard-Code nicht laden und umgekehrt). Optik im Stil großer Sportwetten-Seiten,
      aber nur mit den bestehenden Tokens — keine neuen Farben.
    - Die Live-Leiste liest `fixtures` direkt (für Gäste lesbar, keine Ligen- oder
      Mitgliederdaten) und lädt alle 20 s neu: laufende Spiele, dann die nächsten Anstöße,
      dann frische Endstände. Die Hero-Grafik ist als „Beispiel“ markiert und erfindet
      keine echten Ligen oder Beträge. Google erscheint im Text nur, wenn der Auth-Server
      den Anbieter als aktiv meldet (wie im Anmeldefenster) — sonst verspräche die Seite einen
      Login, den es nicht gibt (Codex-Fund, Runde 2).
    - Animationen per CSS statt GSAP (nicht installiert, für eine Schwebe-/Pop-Animation
      unnötig). Bei `prefers-reduced-motion` stehen sie still — die globale Regel kürzt
      nur die Dauer, Endlos-Schleifen hätten dann geflackert.
    - Bezahl-Ligen werden beim ersten Anpfiff abgesagt, wenn weniger Mitglieder als
      Gewinnränge (mindestens 2) dabei sind. Das stand nirgends — die erste Cloud-Liga
      wurde so abgesagt. Jetzt warnen der Wizard (vor dem Anlegen) und die Liga-Seite
      („Noch N Mitspieler nötig“ mit Einladen-Knopf). Eine abgesagte Liga nennt nur die
      Zahlen („1 von mindestens 3“), nicht die Ursache: Die Liga speichert keinen Grund, und
      auch Ersteller oder Admin können absagen (Codex-Fund).
    - `prefers-reduced-motion` setzt jetzt global `animation-iteration-count: 1` — vorher
      flackerten alle Endlos-Animationen (Skeleton-Pulsieren, Live-Punkte) in der ganzen App.
