/**
 * Database access: PostgreSQL through node-postgres and Drizzle.
 *
 * The application connects as a restricted role (`radar_app`: no DDL, no BYPASSRLS). It never migrates:
 * `pnpm db:migrate` does, with the owner's address (DATABASE_OWNER_URL), before the application starts.
 *
 * Every statement sent through `getDb()` runs in a short transaction of its own that names the workspace
 * the code is acting for (src/db/scope.ts). So a query can never see another workspace's rows, whatever it
 * says, and nothing of one request stays on a pooled connection for the next. Statements that belong
 * together use `inTransaction`, which names the workspace once for all of them.
 */
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "node:path";
import pg from "pg";
import * as schema from "./schema";
import { currentScope, scopeStore } from "./scope";

// Counts and sums come back from PostgreSQL as bigint and numeric, which the driver hands over as text.
// Every such figure in this application fits a JavaScript number (rows, credits, cents of a dollar), and the
// code has always treated them as numbers. This is set on the application's own connections only (see
// ScopedPool), never on the driver as a whole: the worker library shares the driver and reads its own tables
// its own way.
const AS_NUMBER = new Set<number>([pg.types.builtins.INT8, pg.types.builtins.NUMERIC]);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function withNumbers(args: any[]): any[] {
  const q = args[0];
  if (!q || typeof q !== "object") return args;
  const base = q.types ?? pg.types;
  return [{ ...q, types: { getTypeParser: (oid: number, format?: string) => (AS_NUMBER.has(oid) ? Number : base.getTypeParser(oid, format)) } }, ...args.slice(1)];
}
/** A checked-out connection of the application reads counts and sums as numbers, whoever sends the statement. */
function ownConnection<C extends pg.PoolClient>(client: C): C {
  const c = client as C & { __radarNumbers?: boolean };
  if (!c.__radarNumbers) {
    const query = c.query.bind(c);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    c.query = ((...args: any[]) => (query as any)(...withNumbers(args))) as typeof c.query;
    c.__radarNumbers = true;
  }
  return c;
}

export type Db = NodePgDatabase<typeof schema>;
/** A transaction with its workspace already named. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export const MIGRATIONS = path.join(process.cwd(), "drizzle", "pg");
const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Opens the transaction and names its scope in one round trip. The id is checked against WORKSPACE_ID first, so it is safe as a literal. */
const openScope = (workspaceId: string | null, system: boolean) => `begin; select set_config('app.workspace_id', '${workspaceId ?? ""}', true), set_config('app.scope', '${system ? "system" : ""}', true)`;

/** Local development and tests: the disposable cluster of scripts/pg-local.sh, on loopback. */
const LOCAL_PORT = process.env.RADAR_PG_PORT ?? "54329";
/** The owner of the schema on the local cluster: runs migrations, is no superuser and does not bypass row-level security. */
export const LOCAL_OWNER_ROLE = "radar_owner";
export const LOCAL_APP_ROLE = "radar_app_local";
/** The sign-in's own login on the local cluster (role radar_auth; src/lib/auth/db.ts). */
export const LOCAL_AUTH_ROLE = "radar_auth_local";
/** The worker's own login on the local cluster: it runs the queue (role radar_worker). */
export const LOCAL_WORKER_ROLE = "radar_worker_local";
export const localUrl = (database: string, role = LOCAL_APP_ROLE) => `postgres://${role}@127.0.0.1:${LOCAL_PORT}/${database}`;

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return url;
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test") throw new Error("DATABASE_URL is not set. Production needs the address of its PostgreSQL database (the application role, not the owner).");
  return localUrl("radar_dev");
}

/**
 * A pool whose every plain statement is wrapped in `begin; set scope; <statement>; commit` on one
 * connection. `connect()` is the pool's own: a checked-out client is raw, and whoever checks one out
 * (inTransaction) names the scope itself.
 */
class ScopedPool extends pg.Pool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override connect(...args: any[]): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (args.length) return (super.connect as any)(...args);
    return super.connect().then(ownConnection);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override query(...args: any[]): any {
    return (async () => {
      const scope = await currentScope();
      if (scope.workspaceId && !WORKSPACE_ID.test(scope.workspaceId)) throw new Error("Not a workspace id");
      const client = await this.connect();
      try {
        await client.query(openScope(scope.workspaceId, scope.system));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = await (client.query as any)(...args);
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    })();
  }
}

type Holder = { pool?: pg.Pool; db?: Db; url?: string };
const g = globalThis as unknown as { __radarPg?: Holder };
if (!g.__radarPg) g.__radarPg = {};

function open(url: string): Db {
  const holder = g.__radarPg!;
  const pool = new ScopedPool({ connectionString: url, max: Number(process.env.DATABASE_POOL_MAX ?? 8), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  // A broken idle connection must not take the process down; the next statement gets a fresh one.
  pool.on("error", (err) => console.warn("[db] idle connection lost:", err.message));
  holder.pool = pool;
  holder.url = url;
  holder.db = drizzle(pool, { schema });
  return holder.db;
}

/** The database handle (one pool per process). Async because every caller already awaits it. */
export async function getDb(): Promise<Db> {
  const holder = g.__radarPg!;
  const url = databaseUrl();
  if (holder.db && holder.url === url) return holder.db;
  await holder.pool?.end().catch(() => {});
  return open(url);
}

/**
 * Several statements as one unit, in the workspace the code is acting for. Use it where the statements
 * belong together (all or nothing), in place of the old `db.batch`.
 */
export async function inTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await getDb();
  const scope = await currentScope();
  if (scope.workspaceId && !WORKSPACE_ID.test(scope.workspaceId)) throw new Error("Not a workspace id");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.workspace_id', ${scope.workspaceId ?? ""}, true), set_config('app.scope', ${scope.system ? "system" : ""}, true)`);
    // Statements inside go through `tx`. Should any still reach for getDb(), it keeps the same scope.
    return scopeStore.run({ workspaceId: scope.workspaceId ?? undefined, system: scope.system }, async () => await fn(tx));
  });
}

/**
 * Statements that belong together, all or nothing, in one transaction: `batch((db) => [stmt, stmt])`.
 * The `db` given to the builder is the transaction, so the statements must be built from it.
 */
export async function batch(build: (db: Tx) => readonly PromiseLike<unknown>[]): Promise<unknown[]> {
  return inTransaction(async (tx) => {
    const out: unknown[] = [];
    for (const statement of build(tx)) out.push(await statement);
    return out;
  });
}

/** Applies every pending migration with the owner's address. Never called by a web request. */
export async function migrateDatabase(ownerUrl: string): Promise<void> {
  const pool = new pg.Pool({ connectionString: ownerUrl, max: 1 });
  // An idle connection that is cut off must not take the process down.
  pool.on("error", (err) => console.warn("[db] the migration's connection was lost:", err.message));
  try {
    await migrate(drizzle(pool, { schema }), { migrationsFolder: MIGRATIONS });
  } finally {
    await pool.end();
  }
}

/** Closes the pool (scripts and tests, before the process ends or the address changes). */
export async function closeDatabase(): Promise<void> {
  const holder = g.__radarPg!;
  const pool = holder.pool;
  holder.pool = undefined;
  holder.db = undefined;
  holder.url = undefined;
  await pool?.end().catch(() => {});
}

/** The first row of a result, or undefined: what `.get()` gave on the old engine. */
export const firstRow = <T>(rows: T[]): T | undefined => rows[0];

export { schema };
