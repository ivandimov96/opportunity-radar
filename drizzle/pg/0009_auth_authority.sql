-- Sign-in has an authority of its own (docs/migration/STATUS.md, Phase 2). Until now the application's role
-- could read and write every account, password hash, session and reset link, from inside any workspace.
--
--   radar_auth    what the sign-in connects as (Better Auth and src/lib/auth). It alone reads and writes the
--                 credentials, the sessions and the links; it makes accounts and, with a new account, its
--                 workspace. It has no rights on any workspace's data.
--   radar_app     no rights at all on credentials, sessions and links. Of the accounts it sees only those of
--                 the workspace it is acting for, and cannot change them. Of the workspaces it sees only
--                 its own. The product's own bookkeeping (the system scope: the scheduler's round over the
--                 workspaces, the operator's usage page) sees the list of both and may put a workspace on a plan.
-- Both are groups without a login: the operator creates the login roles and makes them members.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'radar_auth') THEN
    CREATE ROLE radar_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO radar_auth;
--> statement-breakpoint
-- Tables the migrations make from here on are granted to radar_app by default (0001); never to radar_auth.
REVOKE ALL ON "auth_accounts", "auth_sessions", "auth_verifications" FROM radar_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "auth_accounts", "auth_sessions", "auth_verifications", "users" TO radar_auth;
--> statement-breakpoint
-- A new account gets a workspace: the sign-in may add one and read them, never change or remove one.
GRANT SELECT, INSERT ON "workspaces" TO radar_auth;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON "users" FROM radar_app;
--> statement-breakpoint
REVOKE INSERT, DELETE ON "workspaces" FROM radar_app;
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "users" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "users_sign_in" ON "users" FOR ALL TO radar_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "users_of_workspace" ON "users" FOR SELECT TO radar_app USING (workspace_id = radar_workspace() OR radar_system());
--> statement-breakpoint
ALTER TABLE "workspaces" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workspaces" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspaces_sign_in" ON "workspaces" FOR ALL TO radar_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "workspaces_own" ON "workspaces" FOR SELECT TO radar_app USING (id = radar_workspace() OR radar_system());
--> statement-breakpoint
CREATE POLICY "workspaces_plan" ON "workspaces" FOR UPDATE TO radar_app USING (radar_system()) WITH CHECK (radar_system());
--> statement-breakpoint
-- The credentials, sessions and links carry no workspace: closed to everyone but the sign-in, also to their owner.
ALTER TABLE "auth_accounts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "auth_accounts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "auth_accounts_sign_in" ON "auth_accounts" FOR ALL TO radar_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "auth_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "auth_sessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "auth_sessions_sign_in" ON "auth_sessions" FOR ALL TO radar_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "auth_verifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "auth_verifications" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "auth_verifications_sign_in" ON "auth_verifications" FOR ALL TO radar_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
-- The function that names the current workspace is all the sign-in needs of the application's own.
GRANT EXECUTE ON FUNCTION radar_workspace() TO radar_auth;
