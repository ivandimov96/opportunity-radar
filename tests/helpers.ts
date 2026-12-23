import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "@/db/schema";
import { LOCAL_APP_ROLE, closeDatabase, getDb, localUrl } from "@/db/client";
import { resetConfigForTests } from "@/lib/config";

/** The migrated, empty database every test database is copied from (made once per run by tests/global-setup.ts). */
export const TEMPLATE_DB = "radar_template";
const admin = (database: string) => localUrl(database, "radar_admin");
let current: string | null = null;
/** Workspaces that exist in every test database beside the product's own ("ws-first"). */
export const TEST_WORKSPACES = ["ws-a", "ws-b", "ws-harbour", "ws-meadow"];

async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: admin("postgres") });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/**
 * A fresh, empty, migrated PostgreSQL database for one test, reached the way the application reaches its own:
 * through the restricted role, with row-level security in force. The previous test's database is dropped.
 */
export async function useTempDb(workspaces: string[] = TEST_WORKSPACES) {
  await closeDatabase();
  await ownerPool?.end().catch(() => {});
  ownerPool = null;
  const name = `radar_t_${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const previous = current;
  await asAdmin(async (c) => {
    if (previous) await c.query(`drop database if exists ${previous} with (force)`);
    await c.query(`create database ${name} template ${TEMPLATE_DB}`);
  });
  // The workspaces the tests act in exist as rows, as a real one does: a row may only belong to a workspace that exists.
  const seed = new pg.Client({ connectionString: admin(name) });
  await seed.connect();
  try {
    await seed.query("insert into workspaces (id, name, plan, created_at) select id, id, 'trial', now() from unnest($1::text[]) as id on conflict do nothing", [workspaces]);
  } finally {
    await seed.end();
  }
  current = name;
  process.env.DATABASE_URL = localUrl(name, LOCAL_APP_ROLE);
  resetConfigForTests();
  return getDb();
}

let ownerPool: pg.Pool | null = null;
/**
 * The owner's view of the current test database: every workspace at once, no row-level security.
 * For arranging and checking a test only. Application code never gets this handle: it would hide
 * exactly the mistakes the restricted role is there to catch.
 */
export function ownerDb() {
  if (!current) throw new Error("ownerDb: no test database is open (call useTempDb first)");
  if (!ownerPool) {
    ownerPool = new pg.Pool({ connectionString: admin(current), max: 2 });
    // The test's database is dropped with its connections still open: an idle one then reports that it was cut
    // off. That is expected here, and without a listener the report would count as an error of the whole run.
    ownerPool.on("error", () => {});
  }
  return drizzle(ownerPool, { schema });
}

/** Drops the last test database of this file (called once per file by tests/setup.ts). */
export async function dropTempDb() {
  await closeDatabase();
  await ownerPool?.end().catch(() => {});
  ownerPool = null;
  const name = current;
  current = null;
  if (name) await asAdmin((c) => c.query(`drop database if exists ${name} with (force)`));
}

export function resetEnv(overrides: Record<string, string | undefined> = {}) {
  for (const k of ["VERCEL", "VERCEL_ENV", "APP_ENV", "APP_URL", "BILLING", "STRIPE_WEBHOOK_SECRET", "RESEARCH_RETENTION_DAYS", "SENDING", "AUTOMATIC_SENDING", "AUTOMATIC_SENDING_MAILBOXES", "MAILBOX_SECRET_OLD", "DEV_REMOTE_DATABASE", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "AI_PROVIDER", "SIGNUP_MODE", "ACCOUNT_EMAILS", "ACCOUNT_SMTP_HOST", "ACCOUNT_SMTP_USER", "ACCOUNT_SMTP_PASSWORD", "ACCOUNT_MAIL_FROM", "ACCOUNT_SMTP_PORT", "MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "AI_INVESTIGATE_MODEL", "AI_OUTREACH_MODEL", "SERPER_API_KEY", "SERPER_CREDIT_BUDGET", "SERPER_MAX_PAGES", "SERPER_CACHE_DAYS", "AI_SPEND_LIMIT_USD", "RESEARCH_MAX_PAGES", "BRAVE_SEARCH_API_KEY", "FIRECRAWL_API_KEY", "FIRECRAWL_API_URL", "FIRECRAWL_MONTHLY_CREDIT_BUDGET", "RESEARCH_REQUIRE_EMAIL", "MAIL_PROVIDER", "MAIL_USER", "MAIL_PASSWORD", "MAIL_FROM", "MAIL_SMTP_HOST", "MAIL_IMAP_HOST"]) delete process.env[k];
  // Tests never touch the network: no off-site lookups, no web search provider.
  process.env.RESEARCH_FOOTPRINT = "false";
  process.env.WEB_SEARCH_PROVIDER = "off";
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  resetConfigForTests();
}
