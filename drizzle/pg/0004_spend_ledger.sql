CREATE TABLE "spend_ledger" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"request_key" text NOT NULL,
	"kind" text NOT NULL,
	"unit" text NOT NULL,
	"period" text,
	"provider" text NOT NULL,
	"model" text,
	"pricing_version" text NOT NULL,
	"run_id" text,
	"reserved" integer NOT NULL,
	"settled" integer,
	"status" text DEFAULT 'reserved' NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX "spend_ledger_request_idx" ON "spend_ledger" USING btree ("request_key");--> statement-breakpoint
CREATE INDEX "spend_ledger_budget_idx" ON "spend_ledger" USING btree ("kind","period","status");--> statement-breakpoint
-- Hand-written from here (see 0001_roles_and_rls.sql for the rules). The ledger is a tenant table: a
-- workspace sees its own rows. The product's own budgets are counted over every workspace, so the system
-- scope sees them all, as it does the queue and the usage counters.
ALTER TABLE "spend_ledger" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "spend_ledger" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "spend_ledger_workspace" ON "spend_ledger" FOR ALL TO radar_app USING (workspace_id = radar_workspace() OR radar_system()) WITH CHECK (workspace_id = radar_workspace() OR radar_system());
--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "workspaces" ("id") ON DELETE CASCADE;
--> statement-breakpoint
-- An amount is never negative, and a settled row says what it cost.
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_amounts" CHECK (reserved >= 0 AND (settled IS NULL OR settled >= 0) AND (status <> 'settled' OR settled IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_status" CHECK (status IN ('reserved', 'settled', 'released', 'unresolved'));
