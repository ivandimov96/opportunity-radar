DROP INDEX "activities_business_idx";--> statement-breakpoint
DROP INDEX "businesses_domain_idx";--> statement-breakpoint
DROP INDEX "businesses_name_city_idx";--> statement-breakpoint
DROP INDEX "businesses_status_idx";--> statement-breakpoint
DROP INDEX "businesses_priority_idx";--> statement-breakpoint
DROP INDEX "investigations_business_idx";--> statement-breakpoint
DROP INDEX "outreach_status_idx";--> statement-breakpoint
DROP INDEX "removed_domain_idx";--> statement-breakpoint
DROP INDEX "removed_name_idx";--> statement-breakpoint
CREATE INDEX "activities_business_created_idx" ON "activities" USING btree ("business_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_usage_ws_created_idx" ON "ai_usage" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "businesses_ws_created_idx" ON "businesses" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "businesses_ws_domain_idx" ON "businesses" USING btree ("workspace_id","website_domain");--> statement-breakpoint
CREATE INDEX "businesses_ws_name_city_idx" ON "businesses" USING btree ("workspace_id","name_normalized","city");--> statement-breakpoint
CREATE INDEX "businesses_ws_phone_idx" ON "businesses" USING btree ("workspace_id","phone");--> statement-breakpoint
CREATE INDEX "businesses_ws_status_idx" ON "businesses" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "businesses_ws_verdict_idx" ON "businesses" USING btree ("workspace_id","verdict");--> statement-breakpoint
CREATE INDEX "campaigns_ws_created_idx" ON "campaigns" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "inbound_draft_idx" ON "inbound_emails" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "inbound_ws_received_idx" ON "inbound_emails" USING btree ("workspace_id","received_at");--> statement-breakpoint
CREATE INDEX "investigations_business_started_idx" ON "investigations" USING btree ("business_id","started_at");--> statement-breakpoint
CREATE INDEX "jobs_ws_created_idx" ON "jobs" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "outreach_ws_status_scheduled_idx" ON "outreach_drafts" USING btree ("workspace_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX "outreach_campaign_idx" ON "outreach_drafts" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "outreach_ws_to_email_idx" ON "outreach_drafts" USING btree ("workspace_id","to_email");--> statement-breakpoint
CREATE INDEX "outreach_ws_sent_idx" ON "outreach_drafts" USING btree ("workspace_id","sent_at");--> statement-breakpoint
CREATE INDEX "pages_investigation_idx" ON "pages" USING btree ("investigation_id");--> statement-breakpoint
CREATE INDEX "prospects_ws_stage_position_idx" ON "prospects" USING btree ("workspace_id","stage","position");--> statement-breakpoint
CREATE INDEX "prospects_ws_next_action_idx" ON "prospects" USING btree ("workspace_id","next_action_at");--> statement-breakpoint
CREATE INDEX "removed_ws_domain_idx" ON "removed_businesses" USING btree ("workspace_id","website_domain");--> statement-breakpoint
CREATE INDEX "removed_ws_name_idx" ON "removed_businesses" USING btree ("workspace_id","name_normalized");--> statement-breakpoint
CREATE INDEX "search_results_business_idx" ON "search_results" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "searches_ws_created_idx" ON "searches" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "users_workspace_idx" ON "users" USING btree ("workspace_id");