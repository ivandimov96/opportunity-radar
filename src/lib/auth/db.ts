/**
 * The sign-in's own connection to the database (migration 0009_auth_authority.sql).
 *
 * It connects as a role of its own, `radar_auth`: the only one that may read or write credentials, sessions
 * and the links that confirm an address or set a new password. The application's role has no rights on
 * those at all, so no page, action or job can reach them by mistake or by a forged query; and this role has
 * no rights on any workspace's data. Only `src/lib/auth` uses it.
 */
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { LOCAL_AUTH_ROLE, databaseUrl } from "@/db/client";
import * as schema from "@/db/schema";

/** The sign-in's own address. Never the application's: that role cannot open the tables sign-in needs. */
export function authDatabaseUrl(): string {
  const url = process.env.AUTH_DATABASE_URL?.trim();
  if (url) return url;
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test") throw new Error("AUTH_DATABASE_URL is not set. Sign-in needs the address of its own database role (radar_auth).");
  // Development and tests: the same local database as the application, by the sign-in's own login.
  const app = new URL(databaseUrl());
  if (!["127.0.0.1", "localhost", "[::1]"].includes(app.hostname)) throw new Error("AUTH_DATABASE_URL is not set, and DATABASE_URL is not on this computer: sign-in needs the address of its own database role (radar_auth).");
  app.username = LOCAL_AUTH_ROLE;
  app.password = "";
  return app.toString();
}

type Holder = { url: string; pool: pg.Pool; db: NodePgDatabase<typeof schema> };
const g = globalThis as unknown as { __radarAuthDb?: Holder };

function holder(): Holder {
  const url = authDatabaseUrl();
  if (g.__radarAuthDb?.url === url) return g.__radarAuthDb;
  void g.__radarAuthDb?.pool.end().catch(() => {});
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.AUTH_POOL_MAX ?? 3), idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000 });
  pool.on("error", (err) => console.warn("[auth] idle connection lost:", err.message));
  g.__radarAuthDb = { url, pool, db: drizzle(pool, { schema }) };
  return g.__radarAuthDb;
}

/** The pool Better Auth runs on. */
export const authPool = (): pg.Pool => holder().pool;
/** Accounts, credentials, sessions and links, for the code of src/lib/auth. No workspace's data is reachable through it. */
export const authDb = (): NodePgDatabase<typeof schema> => holder().db;

export async function closeAuthDb(): Promise<void> {
  const cur = g.__radarAuthDb;
  g.__radarAuthDb = undefined;
  await cur?.pool.end().catch(() => {});
}
