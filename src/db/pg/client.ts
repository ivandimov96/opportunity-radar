/** Kept for the tests that prove tenant isolation on a real database: a plain pool and an explicit workspace. */
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../schema";
import type { Db } from "../client";
import { migrateEverything } from "../migrations";

export type PgDb = Db;
export type WorkspaceTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export const migratePg = migrateEverything;

export function openPool(connectionString: string, max = 5): pg.Pool {
  const pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  pool.on("error", (err) => console.warn("[db] idle connection lost:", err.message));
  return pool;
}
export const dbOf = (pool: pg.Pool): PgDb => drizzle(pool, { schema });

const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Runs `fn` in one transaction that belongs to `workspaceId`. The caller has already established that the acting user may use it. */
export async function withWorkspace<T>(db: PgDb, workspaceId: string, fn: (tx: WorkspaceTx) => Promise<T>): Promise<T> {
  if (!WORKSPACE_ID.test(workspaceId)) throw new Error("withWorkspace: not a workspace id");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    return fn(tx);
  });
}
