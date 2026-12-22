/**
 * Once per test run: the local PostgreSQL cluster is started (loopback only) and a template database is
 * migrated, so each test can copy an empty, migrated database in a few milliseconds.
 * Nothing here can reach a hosted database: the addresses are built for 127.0.0.1.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { LOCAL_APP_ROLE, LOCAL_AUTH_ROLE, LOCAL_OWNER_ROLE, LOCAL_WORKER_ROLE, localUrl } from "@/db/client";
import { migrateEverything } from "@/db/migrations";

const TEMPLATE_DB = "radar_template";

export default async function setup() {
  execFileSync(path.join(process.cwd(), "scripts", "pg-local.sh"), ["start"], { stdio: "ignore" });
  const c = new pg.Client({ connectionString: localUrl("postgres", "radar_admin") });
  await c.connect();
  try {
    // Leftovers of an interrupted run, then a new template from the migrations as they are now.
    const stale = await c.query("select datname from pg_database where datname like 'radar\\_t\\_%' or datname = $1", [TEMPLATE_DB]);
    for (const r of stale.rows) await c.query(`drop database if exists ${r.datname} with (force)`);
    await c.query(`create database ${TEMPLATE_DB} owner ${LOCAL_OWNER_ROLE}`);
  } finally {
    await c.end();
  }
  // Migrated by the owner, who is no superuser: what a migration needs here is what it needs on a hosted database.
  await migrateEverything(localUrl(TEMPLATE_DB, LOCAL_OWNER_ROLE));
  const t = new pg.Client({ connectionString: localUrl(TEMPLATE_DB, LOCAL_OWNER_ROLE) });
  await t.connect();
  try {
    await t.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_APP_ROLE}') then create role ${LOCAL_APP_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_app; end if; end $$`);
    await t.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_WORKER_ROLE}') then create role ${LOCAL_WORKER_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_worker; end if; end $$`);
    await t.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_AUTH_ROLE}') then create role ${LOCAL_AUTH_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_auth; end if; end $$`);
  } finally {
    await t.end();
  }
}
