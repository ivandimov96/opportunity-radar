ALTER TABLE "outreach_drafts" ADD COLUMN "approved_digest" text;--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD COLUMN "delivery" text;--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_one_send_per_step_idx" ON "outreach_drafts" USING btree ("workspace_id","business_id","step") WHERE status in ('queued', 'sending', 'sent') and step <> 9;--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_one_answer_per_reply_idx" ON "outreach_drafts" USING btree ("workspace_id","inbound_id") WHERE status in ('queued', 'sending', 'sent') and step = 9 and inbound_id is not null;