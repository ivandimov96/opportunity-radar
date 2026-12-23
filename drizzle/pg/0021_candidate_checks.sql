CREATE TABLE "candidate_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"batch" text NOT NULL,
	"profile_key" text NOT NULL,
	"seller" text NOT NULL,
	"source" text NOT NULL,
	"found_by" text NOT NULL,
	"position" integer NOT NULL,
	"name" text,
	"domain" text NOT NULL,
	"url" text NOT NULL,
	"alive" boolean NOT NULL,
	"alive_reason" text,
	"outcome" text NOT NULL,
	"why" text NOT NULL,
	"what" text,
	"answers" jsonb NOT NULL,
	"credits" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
	"fits" text,
	"is_alive" text,
	"labelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "candidate_checks_ws_unit_idx" ON "candidate_checks" USING btree ("workspace_id","batch","profile_key","source","domain");
--> statement-breakpoint
-- Hand-written from here (see 0001_roles_and_rls.sql for the rules). A tenant table: a workspace sees its own rows.
GRANT SELECT, INSERT, UPDATE ON "candidate_checks" TO radar_app;
--> statement-breakpoint
REVOKE DELETE ON "candidate_checks" FROM radar_app;
--> statement-breakpoint
ALTER TABLE "candidate_checks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "candidate_checks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "candidate_checks_workspace" ON "candidate_checks" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "candidate_checks" ADD CONSTRAINT "candidate_checks_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "candidate_checks" ADD CONSTRAINT "candidate_checks_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "candidate_checks" ADD CONSTRAINT "candidate_checks_known" CHECK (source IN ('maps', 'web') AND outcome IN ('match', 'unknown', 'reject', 'dead') AND (fits IS NULL OR fits IN ('yes', 'no')) AND (is_alive IS NULL OR is_alive IN ('yes', 'no')));
--> statement-breakpoint
ALTER TABLE "candidate_checks" ADD CONSTRAINT "candidate_checks_answers_shape" CHECK (jsonb_typeof(answers) = 'array');
