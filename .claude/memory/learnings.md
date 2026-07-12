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
