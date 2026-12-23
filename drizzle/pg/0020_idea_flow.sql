CREATE TABLE "funnel_events" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"key" text NOT NULL,
	"event" text NOT NULL,
	"business_id" text,
	"offer_version_id" text,
	"run_id" text,
	"meta" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_authorizations" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"actor_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"search_id" text,
	"offer_version_id" text,
	"max_research" integer NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"done" integer DEFAULT 0 NOT NULL,
	"ceilings" jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"policy_version" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN "assessment" jsonb;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN "run_id" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "offer_version_id" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "idea" jsonb;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "review_status" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "review_reason" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "funnel_events_ws_key_idx" ON "funnel_events" USING btree ("workspace_id","key");--> statement-breakpoint
CREATE INDEX "funnel_events_ws_event_idx" ON "funnel_events" USING btree ("workspace_id","event","at");--> statement-breakpoint
CREATE INDEX "run_authorizations_ws_search_idx" ON "run_authorizations" USING btree ("workspace_id","search_id");
--> statement-breakpoint
-- Hand-written from here (see 0001_roles_and_rls.sql for the rules). Two tenant tables: a workspace sees its own rows.
GRANT SELECT, INSERT, UPDATE ON "run_authorizations" TO radar_app;
--> statement-breakpoint
REVOKE DELETE ON "run_authorizations" FROM radar_app;
--> statement-breakpoint
ALTER TABLE "run_authorizations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "run_authorizations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "run_authorizations_workspace" ON "run_authorizations" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_search_id_same_workspace" FOREIGN KEY ("workspace_id", "search_id") REFERENCES "searches" ("workspace_id", "id") ON DELETE SET NULL ("search_id");
--> statement-breakpoint
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
--> statement-breakpoint
-- A place can never be taken beyond the number that was confirmed, whatever the code does.
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_within_limit" CHECK (reserved >= 0 AND reserved <= max_research AND done >= 0 AND done <= reserved AND max_research BETWEEN 1 AND 50);
--> statement-breakpoint
ALTER TABLE "run_authorizations" ADD CONSTRAINT "run_authorizations_status_known" CHECK (status IN ('active', 'cancelled', 'finished') AND kind IN ('search_sample', 'single'));
--> statement-breakpoint
-- An event is written once and never changed: the application may add and read.
GRANT SELECT, INSERT ON "funnel_events" TO radar_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "funnel_events" FROM radar_app;
--> statement-breakpoint
ALTER TABLE "funnel_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "funnel_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "funnel_events_workspace" ON "funnel_events" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "funnel_events" ADD CONSTRAINT "funnel_events_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "funnel_events" ADD CONSTRAINT "funnel_events_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "funnel_events" ADD CONSTRAINT "funnel_events_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
-- The new columns point inside their own workspace only.
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_run_id_same_workspace" FOREIGN KEY ("workspace_id", "run_id") REFERENCES "run_authorizations" ("workspace_id", "id") ON DELETE SET NULL ("run_id");
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_review_status_known" CHECK (review_status IS NULL OR review_status IN ('pending', 'selected', 'passed', 'watch'));
