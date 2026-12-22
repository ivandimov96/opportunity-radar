CREATE TABLE "billing_events" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"type" text NOT NULL,
	"workspace_id" text,
	"created_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_customer_id" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "plan_event_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_billing_customer_id_unique" UNIQUE("billing_customer_id");--> statement-breakpoint
-- Hand-written from here. Billing events are the product's own bookkeeping: no workspace reads them. The
-- system scope does (the webhook has no signed-in user: the event's signature is its authority).
ALTER TABLE "billing_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "billing_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "billing_events_system" ON "billing_events" FOR ALL TO radar_app USING (radar_system()) WITH CHECK (radar_system());
--> statement-breakpoint
REVOKE UPDATE, DELETE ON "billing_events" FROM radar_app;
