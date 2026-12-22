-- Roles, row-level security and same-workspace references (docs/migration/STATUS.md, Phase 2a).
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
GRANT EXECUTE ON FUNCTION radar_system() TO radar_app;

-- ---------------------------------------------------------------- row-level security
--> statement-breakpoint
ALTER TABLE "activities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "activities" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "activities_workspace" ON "activities" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "ai_usage" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "ai_usage" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ai_usage_workspace" ON "ai_usage" FOR ALL TO radar_app USING (workspace_id = radar_workspace() OR radar_system()) WITH CHECK (workspace_id = radar_workspace() OR radar_system());
--> statement-breakpoint
ALTER TABLE "business_sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "business_sources" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "business_sources_workspace" ON "business_sources" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "businesses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "businesses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "businesses_workspace" ON "businesses" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "campaigns" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "campaigns" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "campaigns_workspace" ON "campaigns" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "email_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "email_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "email_events_workspace" ON "email_events" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "facts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "facts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "facts_workspace" ON "facts" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "inbound_emails" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "inbound_emails" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "inbound_emails_workspace" ON "inbound_emails" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "investigations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "investigations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "investigations_workspace" ON "investigations" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "jobs_workspace" ON "jobs" FOR ALL TO radar_app USING (workspace_id = radar_workspace() OR radar_system()) WITH CHECK (workspace_id = radar_workspace() OR radar_system());
--> statement-breakpoint
ALTER TABLE "mailboxes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "mailboxes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "mailboxes_workspace" ON "mailboxes" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "observations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "observations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "observations_workspace" ON "observations" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "opportunities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "opportunities" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "opportunities_workspace" ON "opportunities" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "outreach_drafts_workspace" ON "outreach_drafts" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "pages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pages" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "pages_workspace" ON "pages" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "prospects" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "prospects" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "prospects_workspace" ON "prospects" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "removed_businesses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "removed_businesses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "removed_businesses_workspace" ON "removed_businesses" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "search_candidates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "search_candidates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "search_candidates_workspace" ON "search_candidates" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "search_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "search_results" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "search_results_workspace" ON "search_results" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "searches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "searches" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "searches_workspace" ON "searches" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "settings_workspace" ON "settings" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "suppressions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "suppressions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "suppressions_workspace" ON "suppressions" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "validation_signals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "validation_signals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "validation_signals_workspace" ON "validation_signals" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "workspace_usage" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "workspace_usage" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_usage_workspace" ON "workspace_usage" FOR ALL TO radar_app USING (workspace_id = radar_workspace() OR radar_system()) WITH CHECK (workspace_id = radar_workspace() OR radar_system());

-- ---------------------------------------------------------------- same-workspace references
-- A row may only point at a row of its own workspace. The parent needs (workspace_id, id) to be unique for that.
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_search_id_same_workspace" FOREIGN KEY ("workspace_id", "search_id") REFERENCES "searches" ("workspace_id", "id") ON DELETE SET NULL ("search_id");
--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_draft_id_same_workspace" FOREIGN KEY ("workspace_id", "draft_id") REFERENCES "outreach_drafts" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_investigation_id_same_workspace" FOREIGN KEY ("workspace_id", "investigation_id") REFERENCES "investigations" ("workspace_id", "id") ON DELETE SET NULL ("investigation_id");
--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_draft_id_same_workspace" FOREIGN KEY ("workspace_id", "draft_id") REFERENCES "outreach_drafts" ("workspace_id", "id") ON DELETE SET NULL ("draft_id");
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_investigation_id_same_workspace" FOREIGN KEY ("workspace_id", "investigation_id") REFERENCES "investigations" ("workspace_id", "id") ON DELETE SET NULL ("investigation_id");
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_investigation_id_same_workspace" FOREIGN KEY ("workspace_id", "investigation_id") REFERENCES "investigations" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_opportunity_id_same_workspace" FOREIGN KEY ("workspace_id", "opportunity_id") REFERENCES "opportunities" ("workspace_id", "id") ON DELETE SET NULL ("opportunity_id");
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_campaign_id_same_workspace" FOREIGN KEY ("workspace_id", "campaign_id") REFERENCES "campaigns" ("workspace_id", "id") ON DELETE SET NULL ("campaign_id");
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_investigation_id_same_workspace" FOREIGN KEY ("workspace_id", "investigation_id") REFERENCES "investigations" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_search_id_same_workspace" FOREIGN KEY ("workspace_id", "search_id") REFERENCES "searches" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE SET NULL ("business_id");
--> statement-breakpoint
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_search_id_same_workspace" FOREIGN KEY ("workspace_id", "search_id") REFERENCES "searches" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "validation_signals" ADD CONSTRAINT "validation_signals_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;

-- ---------------------------------------------------------------- tenant tables point at a real workspace
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "mailboxes" ADD CONSTRAINT "mailboxes_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "removed_businesses" ADD CONSTRAINT "removed_businesses_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "suppressions" ADD CONSTRAINT "suppressions_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "validation_signals" ADD CONSTRAINT "validation_signals_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "workspace_usage" ADD CONSTRAINT "workspace_usage_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;

-- ---------------------------------------------------------------- the product's own workspace
-- Its id is fixed (FIRST_WORKSPACE_ID): the first account owns it, and the product's own settings live in it.
--> statement-breakpoint
INSERT INTO workspaces (id, name, plan, created_at) VALUES ('ws-first', 'First workspace', 'owner', now()) ON CONFLICT (id) DO NOTHING;
