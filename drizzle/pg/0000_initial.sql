CREATE TABLE "activities" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"type" text NOT NULL,
	"content" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"stage" text NOT NULL,
	"model" text NOT NULL,
	"business_id" text,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"estimated_cost_usd" double precision NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "business_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"business_id" text NOT NULL,
	"provider" text NOT NULL,
	"provider_id" text,
	"source_url" text,
	"attribution" text,
	"search_id" text,
	"raw" jsonb,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "businesses" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"industry" text NOT NULL,
	"category" text,
	"website" text,
	"website_domain" text,
	"phone" text,
	"email" text,
	"street" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"lat" double precision,
	"lng" double precision,
	"first_provider" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"status_message" text,
	"verdict" text,
	"summary" text,
	"best_attractiveness" integer,
	"best_confidence" integer,
	"priority" integer,
	"investigated_at" timestamp with time zone,
	"lead_score" integer,
	"kind" text DEFAULT 'unknown' NOT NULL,
	"website_source" text,
	"lead_reasons" jsonb,
	"operating_status" text,
	"brand" text,
	"verdict_reasons" jsonb,
	"email_source" text,
	"email_source_url" text,
	"offer_id" text,
	"research_focus" text,
	"email_status" text,
	"contact_name" text,
	"rating" double precision,
	"review_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "email_events" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"draft_id" text NOT NULL,
	"business_id" text NOT NULL,
	"type" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "facts" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"investigation_id" text,
	"key" text NOT NULL,
	"status" text NOT NULL,
	"value" text,
	"evidence_quote" text,
	"source_url" text,
	"method" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geocode_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_emails" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"draft_id" text,
	"message_id" text NOT NULL,
	"in_reply_to" text,
	"from_email" text,
	"from_name" text,
	"subject" text,
	"body_text" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"kind" text DEFAULT 'reply' NOT NULL,
	"matched_by" text DEFAULT 'thread' NOT NULL,
	"classification" text,
	"classification_confidence" double precision,
	"classification_summary" text,
	"classified_by" text,
	"suggested_reply" text,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "investigations" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"error" text,
	"pages_fetched" integer DEFAULT 0 NOT NULL,
	"pages_failed" integer DEFAULT 0 NOT NULL,
	"facts_verified" integer DEFAULT 0 NOT NULL,
	"facts_rejected" integer DEFAULT 0 NOT NULL,
	"model" text,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"credits_used" integer DEFAULT 0 NOT NULL,
	"workflows" jsonb,
	"verdict" text,
	"verdict_reason" text,
	"warnings" jsonb,
	"notes" jsonb,
	"prompt_version" text
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"idempotency_key" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"error" text,
	"progress" jsonb,
	"scheduled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"locked_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mailboxes" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text NOT NULL,
	"address" text NOT NULL,
	"user" text NOT NULL,
	"password_enc" text NOT NULL,
	"smtp_host" text NOT NULL,
	"smtp_port" integer NOT NULL,
	"imap_host" text NOT NULL,
	"imap_port" integer NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "observations" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"investigation_id" text,
	"ref" text NOT NULL,
	"kind" text NOT NULL,
	"statement" text NOT NULL,
	"evidence_quote" text NOT NULL,
	"source_url" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"investigation_id" text NOT NULL,
	"business_id" text NOT NULL,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"problem_hypothesis" text NOT NULL,
	"proposed_solution" text NOT NULL,
	"why_not_existing_tool" text,
	"expected_value" text,
	"supporting_fact_keys" jsonb NOT NULL,
	"assumptions" jsonb NOT NULL,
	"validation_questions" jsonb NOT NULL,
	"implementation_effort" text NOT NULL,
	"reusability" text NOT NULL,
	"risks" jsonb NOT NULL,
	"sales_angle" text,
	"ai_ratings" jsonb,
	"attractiveness_score" integer NOT NULL,
	"confidence_score" integer NOT NULL,
	"score_breakdown" jsonb NOT NULL,
	"rank" integer DEFAULT 1 NOT NULL,
	"source" text DEFAULT 'ai' NOT NULL,
	"role" text DEFAULT 'secondary' NOT NULL,
	"components" jsonb,
	"why_relevant" text,
	"scope" text,
	"prompt_version" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outreach_drafts" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"opportunity_id" text,
	"style" text NOT NULL,
	"channel" text DEFAULT 'email' NOT NULL,
	"to_email" text,
	"subject" text,
	"body" text NOT NULL,
	"claims" jsonb NOT NULL,
	"warnings" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"edited_by_user" boolean DEFAULT false NOT NULL,
	"model" text,
	"campaign_id" text,
	"step" integer DEFAULT 0 NOT NULL,
	"approved_by" text,
	"inbound_id" text,
	"validation" jsonb,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"prompt_version" text,
	"message_id" text,
	"in_reply_to" text,
	"scheduled_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_from" text,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"investigation_id" text NOT NULL,
	"business_id" text NOT NULL,
	"url" text NOT NULL,
	"final_url" text,
	"kind" text DEFAULT 'other' NOT NULL,
	"status_code" integer,
	"title" text,
	"text" text,
	"markdown" text,
	"html" text,
	"content_hash" text,
	"credits" integer DEFAULT 0 NOT NULL,
	"bytes" integer,
	"error" text,
	"renderer" text DEFAULT 'static' NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "password_resets" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "place_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"release" text NOT NULL,
	"rows" jsonb NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prospects" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"business_id" text PRIMARY KEY NOT NULL,
	"stage" text DEFAULT 'lead' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"next_action" text,
	"next_action_at" timestamp with time zone,
	"position" integer,
	"next_action_key" text,
	"next_action_done" text,
	"hold_until" timestamp with time zone,
	"recontact_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_cache" (
	"key" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"value" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_usage" (
	"provider" text NOT NULL,
	"period" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_usage_provider_period_pk" PRIMARY KEY("provider","period")
);
--> statement-breakpoint
CREATE TABLE "removed_businesses" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"city" text,
	"website_domain" text,
	"phone" text,
	"source_ids" jsonb,
	"verdict" text,
	"note" text,
	"removed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_candidates" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"search_id" text NOT NULL,
	"rank" integer NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"category" text,
	"matched_by" jsonb,
	"website" text,
	"website_domain" text,
	"phone" text,
	"email" text,
	"street" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"lat" double precision,
	"lon" double precision,
	"operating_status" text,
	"brand" text,
	"kind" text DEFAULT 'independent' NOT NULL,
	"lead_score" integer DEFAULT 0 NOT NULL,
	"lead_reasons" jsonb,
	"completeness" integer DEFAULT 0 NOT NULL,
	"sources" jsonb NOT NULL,
	"merge_rule" text,
	"merge_confidence" double precision,
	"possible_duplicate_of" text,
	"business_id" text,
	"saved_via" text,
	"skipped_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "search_results" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"search_id" text NOT NULL,
	"business_id" text NOT NULL,
	"rank" integer NOT NULL,
	"was_new" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "searches" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"name" text NOT NULL,
	"industry" text NOT NULL,
	"category_query" text,
	"country" text DEFAULT 'US' NOT NULL,
	"region" text,
	"city" text,
	"keywords" text,
	"max_results" integer DEFAULT 50 NOT NULL,
	"require_website" boolean DEFAULT true NOT NULL,
	"providers" jsonb NOT NULL,
	"auto_investigate" boolean DEFAULT true NOT NULL,
	"filters" jsonb,
	"status" text DEFAULT 'queued' NOT NULL,
	"stats" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
CREATE TABLE "source_cells" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"scope" text NOT NULL,
	"cell" text NOT NULL,
	"release" text NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"duration_ms" integer,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_places" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"provider_id" text NOT NULL,
	"release" text NOT NULL,
	"cell" text NOT NULL,
	"name" text NOT NULL,
	"name_normalized" text NOT NULL,
	"category" text,
	"category_path" text,
	"website" text,
	"website_domain" text,
	"phone" text,
	"email" text,
	"street" text,
	"city" text,
	"region" text,
	"postal_code" text,
	"country" text,
	"lat" double precision NOT NULL,
	"lon" double precision NOT NULL,
	"operating_status" text,
	"brand" text,
	"confidence" double precision,
	"source_url" text,
	"raw" jsonb,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppressions" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"value" text NOT NULL,
	"kind" text DEFAULT 'email' NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppressions_value_unique" UNIQUE("value")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"email" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"password_hash" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"last_login_at" timestamp with time zone,
	"email_verified_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "validation_signals" (
	"workspace_id" text DEFAULT nullif(current_setting('app.workspace_id', true), '') NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"business_id" text NOT NULL,
	"opportunity_category" text NOT NULL,
	"signal_type" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_usage" (
	"workspace_id" text NOT NULL,
	"period" text NOT NULL,
	"metric" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_usage_workspace_id_period_metric_pk" PRIMARY KEY("workspace_id","period","metric")
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"plan" text DEFAULT 'trial' NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_draft_id_outreach_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."outreach_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facts" ADD CONSTRAINT "facts_investigation_id_investigations_id_fk" FOREIGN KEY ("investigation_id") REFERENCES "public"."investigations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_emails" ADD CONSTRAINT "inbound_emails_draft_id_outreach_drafts_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."outreach_drafts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_investigation_id_investigations_id_fk" FOREIGN KEY ("investigation_id") REFERENCES "public"."investigations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_investigation_id_investigations_id_fk" FOREIGN KEY ("investigation_id") REFERENCES "public"."investigations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_investigation_id_investigations_id_fk" FOREIGN KEY ("investigation_id") REFERENCES "public"."investigations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_results" ADD CONSTRAINT "search_results_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "validation_signals" ADD CONSTRAINT "validation_signals_business_id_businesses_id_fk" FOREIGN KEY ("business_id") REFERENCES "public"."businesses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activities_business_idx" ON "activities" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "business_sources_ws_provider_pid" ON "business_sources" USING btree ("workspace_id","provider","provider_id");--> statement-breakpoint
CREATE INDEX "business_sources_business_idx" ON "business_sources" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "businesses_domain_idx" ON "businesses" USING btree ("website_domain");--> statement-breakpoint
CREATE INDEX "businesses_name_city_idx" ON "businesses" USING btree ("name_normalized","city");--> statement-breakpoint
CREATE INDEX "businesses_status_idx" ON "businesses" USING btree ("status");--> statement-breakpoint
CREATE INDEX "businesses_priority_idx" ON "businesses" USING btree ("priority");--> statement-breakpoint
CREATE INDEX "email_events_draft_idx" ON "email_events" USING btree ("draft_id");--> statement-breakpoint
CREATE INDEX "email_verifications_user_idx" ON "email_verifications" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "facts_business_key" ON "facts" USING btree ("business_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_message_id_idx" ON "inbound_emails" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "inbound_business_idx" ON "inbound_emails" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "investigations_business_idx" ON "investigations" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_idempotency_idx" ON "jobs" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mailboxes_workspace_address_idx" ON "mailboxes" USING btree ("workspace_id","address");--> statement-breakpoint
CREATE UNIQUE INDEX "observations_business_ref" ON "observations" USING btree ("business_id","ref");--> statement-breakpoint
CREATE INDEX "opportunities_business_idx" ON "opportunities" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "opportunities_category_idx" ON "opportunities" USING btree ("category");--> statement-breakpoint
CREATE INDEX "outreach_business_idx" ON "outreach_drafts" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "outreach_status_idx" ON "outreach_drafts" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "outreach_message_id_idx" ON "outreach_drafts" USING btree ("message_id");--> statement-breakpoint
CREATE INDEX "pages_business_idx" ON "pages" USING btree ("business_id");--> statement-breakpoint
CREATE INDEX "password_resets_user_idx" ON "password_resets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "removed_domain_idx" ON "removed_businesses" USING btree ("website_domain");--> statement-breakpoint
CREATE INDEX "removed_name_idx" ON "removed_businesses" USING btree ("name_normalized");--> statement-breakpoint
CREATE INDEX "search_candidates_search_idx" ON "search_candidates" USING btree ("search_id","rank");--> statement-breakpoint
CREATE INDEX "search_candidates_business_idx" ON "search_candidates" USING btree ("business_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_results_pk" ON "search_results" USING btree ("search_id","business_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "source_cells_key" ON "source_cells" USING btree ("provider","scope","cell");--> statement-breakpoint
CREATE UNIQUE INDEX "source_places_provider_pid" ON "source_places" USING btree ("provider","provider_id");--> statement-breakpoint
CREATE INDEX "source_places_cell_idx" ON "source_places" USING btree ("provider","cell");--> statement-breakpoint
CREATE INDEX "source_places_latlon_idx" ON "source_places" USING btree ("lat","lon");--> statement-breakpoint
CREATE INDEX "source_places_domain_idx" ON "source_places" USING btree ("website_domain");--> statement-breakpoint
CREATE INDEX "source_places_name_idx" ON "source_places" USING btree ("name_normalized");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_idx" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "validation_category_idx" ON "validation_signals" USING btree ("opportunity_category");