#!/usr/bin/env bash
# The idea-first flow, to try on this computer with made-up businesses (docs/REDESIGN.md).
#
# A database of its own (radar_demo, made new each time), the real web application and the real worker, and a
# fictional world in place of every outside service: no search credits, no website reading, no model, no
# email. This computer's development settings and its database (radar_dev) are not read and not touched.
#
#   pnpm demo            # then open http://127.0.0.1:3200 and sign in as demo@radar.example / Demo-pass-1
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${DEMO_PORT:-3200}"
DB=radar_demo
export APP_ENV=test NODE_ENV=development
export DATABASE_URL="postgres://radar_app_local@127.0.0.1:54329/$DB"
export DATABASE_OWNER_URL="postgres://radar_owner@127.0.0.1:54329/$DB"
export WORKER_DATABASE_URL="postgres://radar_worker_local@127.0.0.1:54329/$DB"
export AUTH_DATABASE_URL="postgres://radar_auth_local@127.0.0.1:54329/$DB"
export AUTH_SECRET="demo-secret-not-used-anywhere-else" APP_URL="http://127.0.0.1:$PORT"
# Not keys: the demo worker never calls these services (scripts/demo/install.ts stands in for them).
export ANTHROPIC_API_KEY="demo-not-a-key" FIRECRAWL_API_KEY="demo-not-a-key" SERPER_API_KEY="demo-not-a-key" OPENAI_API_KEY=""
export SERPER_MAX_PAGES=1 FIRECRAWL_RPM=600 FIRECRAWL_CONCURRENCY=4 RESEARCH_FOOTPRINT=false
export MAIL_PROVIDER=fake MAIL_USER="nell@harbourforms.example" MAIL_PASSWORD=""
export GOOGLE_CLIENT_ID="" GOOGLE_CLIENT_SECRET="" MICROSOFT_CLIENT_ID="" MICROSOFT_CLIENT_SECRET="" ACCOUNT_EMAILS="" ACCOUNT_SMTP_HOST="" BILLING="" AUTOMATIC_SENDING=""
scripts/pg-local.sh start
scripts/pg-local.sh recreate "$DB"
pnpm exec tsx src/db/migrate.ts
pnpm exec tsx tests/fixtures/seed-demo.ts
pnpm exec tsx scripts/demo/worker.ts &
WORKER=$!
trap 'kill $WORKER 2>/dev/null || true' EXIT INT TERM
# Built and served, not "next dev": the development server of this project may be running beside it.
NODE_ENV=production pnpm exec next build
NODE_ENV=production pnpm exec next start -p "$PORT"
