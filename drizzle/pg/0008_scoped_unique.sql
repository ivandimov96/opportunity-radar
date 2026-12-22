ALTER TABLE "suppressions" DROP CONSTRAINT "suppressions_value_unique";--> statement-breakpoint
DROP INDEX "inbound_message_id_idx";--> statement-breakpoint
DROP INDEX "jobs_idempotency_idx";--> statement-breakpoint
DROP INDEX "outreach_message_id_idx";--> statement-breakpoint
DROP INDEX "spend_ledger_request_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_ws_message_id_idx" ON "inbound_emails" USING btree ("workspace_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_ws_idempotency_idx" ON "jobs" USING btree ("workspace_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_ws_message_id_idx" ON "outreach_drafts" USING btree ("workspace_id","message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "spend_ledger_ws_request_idx" ON "spend_ledger" USING btree ("workspace_id","request_key");--> statement-breakpoint
CREATE UNIQUE INDEX "suppressions_ws_value_idx" ON "suppressions" USING btree ("workspace_id","value");