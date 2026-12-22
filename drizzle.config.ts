/**
 * Migrations of the PostgreSQL schema. After changing src/db/schema.ts:
 *
 *   pnpm db:generate --name <what_changed>
 *
 * The result is SQL to read and review. What a table definition cannot say (roles, row-level security,
 * same-workspace references) is added to a migration by hand; see drizzle/pg/0001_roles_and_rls.sql.
 * The SQLite migrations in drizzle/legacy-sqlite are history and are not touched by this file.
 */
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle/pg",
  // Only the viewer (`pnpm db:studio`) connects: the local development database unless another address is given.
  // As the local cluster's superuser, not the schema's owner: the owner is bound by row-level security and would see
  // empty tables. (`pnpm db:generate` connects to nothing.)
  dbCredentials: { url: process.env.DATABASE_OWNER_URL ?? `postgres://radar_admin@127.0.0.1:${process.env.RADAR_PG_PORT ?? "54329"}/radar_dev` },
});
