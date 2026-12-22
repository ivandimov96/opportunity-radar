#!/usr/bin/env bash
# Local development: the web application and the worker, each a process of its own, as in production.
#   pnpm dev        both
#   pnpm dev:web    the web application alone (no jobs run)
#   pnpm worker     the worker alone
# The database is started and migrated first (package.json "predev"). Stopping this stops both.
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm -s worker &
WORKER=$!
pnpm exec next dev &
WEB=$!
# Both run in the background and this script waits: a shell acts on a signal only between commands, so with
# the web application in the foreground a "kill" of this script did nothing until that had ended by itself.
stop() {
  trap - EXIT INT TERM
  kill "$WEB" "$WORKER" 2>/dev/null || true
  wait "$WEB" "$WORKER" 2>/dev/null || true
}
trap stop EXIT INT TERM
# Ends when the web application does (or on a signal); the worker is stopped with it.
wait "$WEB" || true
