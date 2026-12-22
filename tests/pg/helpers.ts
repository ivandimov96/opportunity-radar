/**
 * A real PostgreSQL for tests that SQLite cannot stand in for (row-level security, roles, transactions).
 * Each test file gets a database of its own on the disposable local cluster (scripts/pg-local.sh), migrated
 * by the owner and used through the restricted application role, exactly as the application does.
 */
import pg from "pg";
import { dbOf, migratePg, openPool, type PgDb } from "@/db/pg/client";

const PORT = process.env.RADAR_PG_PORT ?? "54329";
const admin = (database: string) => `postgres://radar_admin@127.0.0.1:${PORT}/${database}`;
export const APP_LOGIN = "radar_app_test";

export interface TestDatabase {
  name: string;
  /** The application's view: the restricted role. */
  pool: pg.Pool;
  db: PgDb;
  /** The owner's view, for arranging a test. Never used by application code. */
  owner: pg.Pool;
  close: () => Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `radar_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const root = new pg.Client({ connectionString: admin("postgres") });
  await root.connect();
  try {
    await root.query(`create database ${name} owner radar_owner`);
  } finally {
    await root.end();
  }
  // Migrated by the owner of the schema (no superuser); `owner` below is the superuser's view, for arranging a test.
  const schemaOwner = `postgres://radar_owner@127.0.0.1:${PORT}/${name}`;
  await migratePg(schemaOwner);
  const asOwner = new pg.Client({ connectionString: schemaOwner });
  await asOwner.connect();
  try {
    await asOwner.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP_LOGIN}') then create role ${APP_LOGIN} login nosuperuser nocreatedb nocreaterole nobypassrls in role radar_app; end if; end $$`);
  } finally {
    await asOwner.end();
  }
  const owner = openPool(admin(name), 2);
  const pool = openPool(`postgres://${APP_LOGIN}@127.0.0.1:${PORT}/${name}`, 2);
  return {
    name,
    pool,
    db: dbOf(pool),
    owner,
    close: async () => {
      await pool.end();
      await owner.end();
      const c = new pg.Client({ connectionString: admin("postgres") });
      await c.connect();
      try {
        await c.query(`drop database if exists ${name} with (force)`);
      } finally {
        await c.end();
      }
    },
  };
}
