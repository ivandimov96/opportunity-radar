#!/usr/bin/env python3
"""
Writes the hand-reviewed part of the first PostgreSQL migration (drizzle/pg/0001_roles_and_rls.sql):
roles, grants, row-level security on every tenant table, and same-workspace foreign keys.

It reads the tables and foreign keys from drizzle/pg/0000_initial.sql, so it names exactly what exists.
The result is SQL to be read and reviewed like any other migration; run this only to regenerate it before
the first release of the schema, never after it has been applied somewhere that matters.
"""
import re, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[2]
sql = (ROOT / "drizzle/pg/0000_initial.sql").read_text()
GLOBAL = {"workspaces", "users", "sessions", "email_verifications", "password_resets", "place_cache", "provider_cache", "geocode_cache", "source_cells", "source_places", "provider_usage"}

tables = re.findall(r'CREATE TABLE "([a-z_]+)"', sql)
tenant = [t for t in tables if t not in GLOBAL]
fks = re.findall(r'ALTER TABLE "([a-z_]+)" ADD CONSTRAINT "[^"]+" FOREIGN KEY \("([a-z_]+)"\) REFERENCES "public"\."([a-z_]+)"\("id"\) ON DELETE ([a-z ]+) ON UPDATE', sql)

out = []
w = out.append
w("""-- Roles, row-level security and same-workspace references (docs/migration/STATUS.md, Phase 2a).
-- Written by scripts/migration/gen-pg-rls.py from the tables of 0000_initial.sql, then reviewed.
--
-- Who may do what:
--   the owner of the schema  runs migrations and nothing else. The application never connects as the owner.
--   radar_app                the web application and the worker. No BYPASSRLS, no DDL. It sees a tenant row
--                            only inside a transaction that names its workspace (app.workspace_id).
-- Both are groups without a login: the operator creates the login roles and makes them members.
-- A missing workspace shows no rows and refuses every write: it fails closed.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'radar_app') THEN
    CREATE ROLE radar_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO radar_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO radar_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO radar_app;
--> statement-breakpoint
-- The migration history is the owner's alone.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'drizzle') THEN
    REVOKE ALL ON SCHEMA drizzle FROM radar_app;
  END IF;
END $$;
--> statement-breakpoint
-- The workspace of the current transaction; null when none was named.
CREATE FUNCTION radar_workspace() RETURNS text LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT nullif(current_setting('app.workspace_id', true), '') $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION radar_workspace() TO radar_app;
--> statement-breakpoint
-- The product's own work that spans workspaces by design (claiming the next job, the product's budget, the
-- operator's usage page). It is asked for by name in code (withSystem) and only opens the tables listed
-- under "system scope" below; every other tenant table stays closed to it.
CREATE FUNCTION radar_system() RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT coalesce(current_setting('app.scope', true), '') = 'system' $$;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION radar_system() TO radar_app;""")
SYSTEM_SCOPE = ["jobs", "ai_usage", "workspace_usage"]

w("\n-- ---------------------------------------------------------------- row-level security")
for t in tenant:
    w("--> statement-breakpoint")
    w(f'ALTER TABLE "{t}" ENABLE ROW LEVEL SECURITY;')
    w("--> statement-breakpoint")
    # FORCE: the policy also binds the table's owner, so a mistake in a migration script cannot read across workspaces unnoticed.
    w(f'ALTER TABLE "{t}" FORCE ROW LEVEL SECURITY;')
    w("--> statement-breakpoint")
    rule = "workspace_id = radar_workspace()" + (" OR radar_system()" if t in SYSTEM_SCOPE else "")
    w(f'CREATE POLICY "{t}_workspace" ON "{t}" FOR ALL TO radar_app USING ({rule}) WITH CHECK ({rule});')

w("\n-- ---------------------------------------------------------------- same-workspace references")
w("-- A row may only point at a row of its own workspace. The parent needs (workspace_id, id) to be unique for that.")
parents = sorted({p for (c, col, p, od) in fks if c in tenant and p in tenant})
for p in parents:
    w("--> statement-breakpoint")
    w(f'ALTER TABLE "{p}" ADD CONSTRAINT "{p}_workspace_id_key" UNIQUE ("workspace_id", "id");')
for (c, col, p, od) in fks:
    if c in tenant and p in tenant:
        # SET NULL on a two-column key would also clear workspace_id: name the one column to clear (PostgreSQL 15+).
        action = f'SET NULL ("{col}")' if od.strip() == "set null" else od.strip().upper()
        w("--> statement-breakpoint")
        w(f'ALTER TABLE "{c}" ADD CONSTRAINT "{c}_{col}_same_workspace" FOREIGN KEY ("workspace_id", "{col}") REFERENCES "{p}" ("workspace_id", "id") ON DELETE {action};')

w("\n-- ---------------------------------------------------------------- tenant tables point at a real workspace")
for t in tenant:
    w("--> statement-breakpoint")
    w(f'ALTER TABLE "{t}" ADD CONSTRAINT "{t}_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;')

w("\n-- ---------------------------------------------------------------- the product's own workspace")
w("-- Its id is fixed (FIRST_WORKSPACE_ID): the first account owns it, and the product's own settings live in it.")
w("--> statement-breakpoint")
w("INSERT INTO workspaces (id, name, plan, created_at) VALUES ('ws-first', 'First workspace', 'owner', now()) ON CONFLICT (id) DO NOTHING;")

path = ROOT / "drizzle/pg/0001_roles_and_rls.sql"
path.write_text("\n".join(out) + "\n")
print(f"{len(tenant)} tenant tables with policies; {len(parents)} parents; {sum(1 for f in fks if f[0] in tenant and f[2] in tenant)} same-workspace references; global: {len(tables) - len(tenant)}")
