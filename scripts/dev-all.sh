#!/usr/bin/env bash
# Startet die komplette lokale Dev-Umgebung: Supabase (DB + Auth),
# Edge Functions und den Vite-Dev-Server. Beenden mit Ctrl-C.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

red() { printf '\033[31m%s\033[0m\n' "$1"; }
dim() { printf '\033[2m%s\033[0m\n' "$1"; }

if ! docker info >/dev/null 2>&1; then
  red "Docker läuft nicht — bitte Docker Desktop starten und erneut versuchen."
  exit 1
fi

if ! pnpm exec supabase status >/dev/null 2>&1; then
  dim "Supabase ist noch nicht gestartet — starte (kann beim ersten Mal dauern) …"
  pnpm exec supabase start
else
  dim "Supabase läuft bereits."
fi

if [ ! -f apps/web/.env ]; then
  red "apps/web/.env fehlt — lege sie an (Vorlage: .env.example, Werte aus 'pnpm exec supabase status')."
  exit 1
fi

if [ ! -f supabase/functions/.env ]; then
  red "supabase/functions/.env fehlt — Edge Functions brauchen sie (Keys siehe .env.example)."
  exit 1
fi

# SIWS ist auf localhost:5173 gelockt (SITE_DOMAIN) — ein belegter Port
# würde Vite still auf 5174 ausweichen lassen und den Login mit 401 brechen.
if lsof -nP -iTCP:5173 -sTCP:LISTEN >/dev/null 2>&1; then
  red "Port 5173 ist belegt — der Wallet-Login funktioniert nur auf localhost:5173."
  dim "Blockierenden Prozess finden: lsof -nP -iTCP:5173 -sTCP:LISTEN"
  exit 1
fi

# Beide Prozesse parallel; Ctrl-C beendet beide sauber.
cleanup() {
  trap - INT TERM
  kill 0 2>/dev/null || true
}
trap cleanup INT TERM

pnpm exec supabase functions serve --env-file supabase/functions/.env &
pnpm --filter @prediq/web dev &

wait
