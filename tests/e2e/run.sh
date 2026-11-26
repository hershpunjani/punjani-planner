#!/usr/bin/env bash
# Runs the end-to-end checks against a fresh practice copy of the app.
# Needs: npm install, and Python with `pip install playwright`.
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${PP_PORT:-8788}"
rm -rf .wrangler/state
node scripts/build-static.mjs >/dev/null
npx wrangler d1 migrations apply punjani-planner --local -c wrangler.practice.jsonc >/dev/null
node scripts/make-users.mjs "http://localhost:$PORT" >/dev/null
npx wrangler d1 execute punjani-planner --local -c wrangler.practice.jsonc --file scripts/users.sql >/dev/null
npx wrangler dev -c wrangler.practice.jsonc --port "$PORT" >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -sf "http://localhost:$PORT/api/config" >/dev/null && break; sleep 1; done
PP_BASE="http://localhost:$PORT" python3 tests/e2e/app_flows.py
