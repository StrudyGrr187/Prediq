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
