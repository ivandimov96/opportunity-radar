CREATE TABLE "offer_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"offer_id" text NOT NULL,
	"digest" text NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "businesses" ADD COLUMN "offer_version_id" text;--> statement-breakpoint
ALTER TABLE "investigations" ADD COLUMN "offer_version_id" text;--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "offer_version_id" text;--> statement-breakpoint
ALTER TABLE "searches" ADD COLUMN "offer_version_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_versions_ws_offer_digest_idx" ON "offer_versions" USING btree ("workspace_id","offer_id","digest");--> statement-breakpoint
-- Hand-written from here (see 0001_roles_and_rls.sql for the rules). A tenant table: a workspace sees its own versions.
ALTER TABLE "offer_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "offer_versions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "offer_versions_workspace" ON "offer_versions" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "offer_versions" ADD CONSTRAINT "offer_versions_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "offer_versions" ADD CONSTRAINT "offer_versions_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
-- A version is written once and never changed: the application may add and read, not update or delete.
REVOKE UPDATE, DELETE ON "offer_versions" FROM radar_app;
--> statement-breakpoint
-- Work points at a version of its own workspace only.
ALTER TABLE "searches" ADD CONSTRAINT "searches_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_offer_version_id_same_workspace" FOREIGN KEY ("workspace_id", "offer_version_id") REFERENCES "offer_versions" ("workspace_id", "id");
