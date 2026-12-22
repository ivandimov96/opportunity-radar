/**
 * Everything the owner applies to a database, in order (never part of the web bundle):
 *  1. Graphile Worker's own schema, by its own migrations: the queue's tables are its business, not ours;
 *  2. the application's migrations (drizzle/pg);
 *  3. the worker's rights on (1), which have to be given again whenever (1) changes.
 */
import fs from "node:fs";
import path from "node:path";
import { runMigrations } from "graphile-worker";
import pg from "pg";
import { migrateDatabase } from "./client";

export async function migrateEverything(ownerUrl: string): Promise<void> {
  await runMigrations({ connectionString: ownerUrl });
  await migrateDatabase(ownerUrl);
  // 3. the worker's rights on Graphile's tables, again after every migration of them (see the file).
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query(fs.readFileSync(path.join(process.cwd(), "src", "db", "queue-grants.sql"), "utf8"));
  } finally {
    await c.end();
  }
}
