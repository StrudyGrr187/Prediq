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
