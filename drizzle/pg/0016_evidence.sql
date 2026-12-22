CREATE TABLE "evidence" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"business_id" text NOT NULL,
	"page_id" text NOT NULL,
	"quote" text NOT NULL,
	"start_offset" integer NOT NULL,
	"end_offset" integer NOT NULL,
	"text_digest" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "facts" ADD COLUMN "evidence_id" text;--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "evidence_id" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "text_digest" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "extraction_version" text;--> statement-breakpoint
ALTER TABLE "pages" ADD COLUMN "language" text;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evidence_business_idx" ON "evidence" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "evidence_page_idx" ON "evidence" USING btree ("page_id");--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Hand-written from here (see 0001_roles_and_rls.sql for the rules).
ALTER TABLE "evidence" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "evidence" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "evidence_workspace" ON "evidence" FOR ALL TO radar_app USING (workspace_id = radar_workspace()) WITH CHECK (workspace_id = radar_workspace());
--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_workspace_id_key" UNIQUE ("workspace_id", "id");
--> statement-breakpoint
-- Evidence belongs to a business and a page of its own workspace; a fact points at evidence of its own workspace.
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_business_id_same_workspace" FOREIGN KEY ("workspace_id", "business_id") REFERENCES "businesses" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_page_id_same_workspace" FOREIGN KEY ("workspace_id", "page_id") REFERENCES "pages" ("workspace_id", "id") ON DELETE CASCADE;
--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_evidence_id_same_workspace" FOREIGN KEY ("workspace_id", "evidence_id") REFERENCES "evidence" ("workspace_id", "id") ON DELETE SET NULL ("evidence_id");
--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_evidence_id_same_workspace" FOREIGN KEY ("workspace_id", "evidence_id") REFERENCES "evidence" ("workspace_id", "id") ON DELETE SET NULL ("evidence_id");
--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_offsets" CHECK (start_offset >= 0 AND end_offset > start_offset AND char_length(quote) > 0);
--> statement-breakpoint
-- A page version and a piece of evidence are written once: the application may add, read and remove them
-- (with their business or their research run), never change one.
REVOKE UPDATE ON "pages", "evidence" FROM radar_app;
