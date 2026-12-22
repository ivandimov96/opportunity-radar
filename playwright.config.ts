import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  use: { baseURL: "http://127.0.0.1:3100", headless: true },
  webServer: {
    // A fresh PostgreSQL database every run, on the local cluster (loopback only): migrated by the owner, used by the restricted role.
    command: "scripts/pg-local.sh start && scripts/pg-local.sh recreate radar_e2e && pnpm exec tsx src/db/migrate.ts && pnpm exec tsx tests/fixtures/seed-e2e.ts && pnpm exec next build && node scripts/build-worker.mjs && (node dist/worker/main.mjs & pnpm exec next start -p 3100)",
    url: "http://127.0.0.1:3100/login",
    reuseExistingServer: false,
    timeout: 120_000,
    // Offline: no model provider, no crawling, no search credits, and an in-memory mailbox (nothing is ever sent).
    // APP_ENV says this built app is a test, and every address is the local cluster's, so a settings file on this computer is never used.
    // The worker is a process of its own here too, built and started as production starts it, beside the web application with the same offline settings
    // (never through `pnpm worker`, which would read this computer's development settings).
    env: { APP_ENV: "test", WORKER_DATABASE_URL: "postgres://radar_worker_local@127.0.0.1:54329/radar_e2e", DATABASE_URL: "postgres://radar_app_local@127.0.0.1:54329/radar_e2e", DATABASE_OWNER_URL: "postgres://radar_owner@127.0.0.1:54329/radar_e2e", AUTH_DATABASE_URL: "postgres://radar_auth_local@127.0.0.1:54329/radar_e2e", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "", MICROSOFT_CLIENT_ID: "", MICROSOFT_CLIENT_SECRET: "", ACCOUNT_EMAILS: "", ACCOUNT_SMTP_HOST: "", AUTH_SECRET: "browser-test-secret-not-used-anywhere-else", ANTHROPIC_API_KEY: "", OPENAI_API_KEY: "", FIRECRAWL_API_KEY: "", SERPER_API_KEY: "", MAIL_PROVIDER: "fake", MAIL_USER: "ivan@dimov.example", MAIL_PASSWORD: "" },
  },
});
