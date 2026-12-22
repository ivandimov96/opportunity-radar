/**
 * Applies the migrations with the owner's address, then (on the local cluster only) makes sure the
 * application's login exists. `pnpm db:migrate`; the application itself never migrates.
 */
import pg from "pg";
import { LOCAL_APP_ROLE, LOCAL_AUTH_ROLE, LOCAL_OWNER_ROLE, LOCAL_WORKER_ROLE, databaseUrl, localUrl } from "./client";
import { migrateEverything } from "./migrations";

const owner = process.env.DATABASE_OWNER_URL?.trim() || (process.env.DATABASE_URL?.trim() ? "" : localUrl("radar_dev", LOCAL_OWNER_ROLE));
if (!owner) {
  console.error("DATABASE_OWNER_URL is not set: migrations need the owner's address, which the application never uses.");
  process.exit(1);
}
await migrateEverything(owner);
if (/@(127\.0\.0\.1|localhost)[:/]/.test(owner)) {
  // Local only: a login that is a member of radar_app and nothing more. A hosted database gets its login from its operator.
  const c = new pg.Client({ connectionString: owner });
  await c.connect();
  try {
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_APP_ROLE}') then create role ${LOCAL_APP_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_app; end if; end $$`);
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_WORKER_ROLE}') then create role ${LOCAL_WORKER_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_worker; end if; end $$`);
    await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${LOCAL_AUTH_ROLE}') then create role ${LOCAL_AUTH_ROLE} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_auth; end if; end $$`);
  } finally {
    await c.end();
  }
}
console.log(`Database migrated (${new URL(owner).pathname.slice(1)}). The application connects as ${new URL(databaseUrl()).username}.`);
