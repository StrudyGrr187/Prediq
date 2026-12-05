#!/usr/bin/env bash
# Type-check every Supabase Edge Function with Deno (the runtime they deploy to).
#
# Runs on an isolated copy in a temp dir: Deno 2.9+ otherwise "migrates" the
# pnpm workspace config into the root package.json when it finds
# pnpm-workspace.yaml nearby. Catches Deno-only failures (e.g. a global
# `Buffer` that does not exist in the edge runtime) before they reach Devnet.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cp -R "$ROOT/supabase/functions" "$TMP/functions"
rm -f "$TMP/functions/.env"
printf '{"nodeModulesDir":"none","lock":false}\n' > "$TMP/functions/deno.json"

DENO="${DENO_BIN:-}"
if [ -z "$DENO" ]; then
  if command -v deno >/dev/null 2>&1; then DENO="deno"; else DENO="npx --yes deno@2"; fi
fi

cd "$TMP/functions"
# shellcheck disable=SC2086
$DENO check --quiet ./*/index.ts
echo "edge functions: deno check ok"
