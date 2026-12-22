-- The shape of every JSON column, checked by the database (docs/migration/STATUS.md, Phase 2: "validate JSONB").
-- The application validates what it reads and writes with its own schemas; this is the floor under it: a list
-- column holds a list and an object column an object, whoever wrote the row. A column that may be empty is
-- NULL, not the JSON value null. (settings.value is left out: a setting is a text, a number, a list or an object.)
ALTER TABLE "offer_versions" ADD CONSTRAINT "offer_versions_content_is_object" CHECK ("content" IS NULL OR jsonb_typeof("content") = 'object');
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_providers_is_array" CHECK ("providers" IS NULL OR jsonb_typeof("providers") = 'array');
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_filters_is_object" CHECK ("filters" IS NULL OR jsonb_typeof("filters") = 'object');
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_stats_is_object" CHECK ("stats" IS NULL OR jsonb_typeof("stats") = 'object');
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_lead_reasons_is_array" CHECK ("lead_reasons" IS NULL OR jsonb_typeof("lead_reasons") = 'array');
--> statement-breakpoint
ALTER TABLE "businesses" ADD CONSTRAINT "businesses_verdict_reasons_is_array" CHECK ("verdict_reasons" IS NULL OR jsonb_typeof("verdict_reasons") = 'array');
--> statement-breakpoint
ALTER TABLE "business_sources" ADD CONSTRAINT "business_sources_raw_is_object" CHECK ("raw" IS NULL OR jsonb_typeof("raw") = 'object');
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_workflows_is_array" CHECK ("workflows" IS NULL OR jsonb_typeof("workflows") = 'array');
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_warnings_is_array" CHECK ("warnings" IS NULL OR jsonb_typeof("warnings") = 'array');
--> statement-breakpoint
ALTER TABLE "investigations" ADD CONSTRAINT "investigations_notes_is_array" CHECK ("notes" IS NULL OR jsonb_typeof("notes") = 'array');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_supporting_fact_keys_is_array" CHECK ("supporting_fact_keys" IS NULL OR jsonb_typeof("supporting_fact_keys") = 'array');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_assumptions_is_array" CHECK ("assumptions" IS NULL OR jsonb_typeof("assumptions") = 'array');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_validation_questions_is_array" CHECK ("validation_questions" IS NULL OR jsonb_typeof("validation_questions") = 'array');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_risks_is_array" CHECK ("risks" IS NULL OR jsonb_typeof("risks") = 'array');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_ai_ratings_is_object" CHECK ("ai_ratings" IS NULL OR jsonb_typeof("ai_ratings") = 'object');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_score_breakdown_is_object" CHECK ("score_breakdown" IS NULL OR jsonb_typeof("score_breakdown") = 'object');
--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_components_is_array" CHECK ("components" IS NULL OR jsonb_typeof("components") = 'array');
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_claims_is_array" CHECK ("claims" IS NULL OR jsonb_typeof("claims") = 'array');
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_warnings_is_array" CHECK ("warnings" IS NULL OR jsonb_typeof("warnings") = 'array');
--> statement-breakpoint
ALTER TABLE "outreach_drafts" ADD CONSTRAINT "outreach_drafts_validation_is_object" CHECK ("validation" IS NULL OR jsonb_typeof("validation") = 'object');
--> statement-breakpoint
ALTER TABLE "email_events" ADD CONSTRAINT "email_events_detail_is_object" CHECK ("detail" IS NULL OR jsonb_typeof("detail") = 'object');
--> statement-breakpoint
ALTER TABLE "removed_businesses" ADD CONSTRAINT "removed_businesses_source_ids_is_array" CHECK ("source_ids" IS NULL OR jsonb_typeof("source_ids") = 'array');
--> statement-breakpoint
ALTER TABLE "activities" ADD CONSTRAINT "activities_metadata_is_object" CHECK ("metadata" IS NULL OR jsonb_typeof("metadata") = 'object');
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_payload_is_object" CHECK ("payload" IS NULL OR jsonb_typeof("payload") = 'object');
--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_progress_is_object" CHECK ("progress" IS NULL OR jsonb_typeof("progress") = 'object');
--> statement-breakpoint
ALTER TABLE "source_places" ADD CONSTRAINT "source_places_raw_is_object" CHECK ("raw" IS NULL OR jsonb_typeof("raw") = 'object');
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_matched_by_is_array" CHECK ("matched_by" IS NULL OR jsonb_typeof("matched_by") = 'array');
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_lead_reasons_is_array" CHECK ("lead_reasons" IS NULL OR jsonb_typeof("lead_reasons") = 'array');
--> statement-breakpoint
ALTER TABLE "search_candidates" ADD CONSTRAINT "search_candidates_sources_is_array" CHECK ("sources" IS NULL OR jsonb_typeof("sources") = 'array');
--> statement-breakpoint
ALTER TABLE "place_cache" ADD CONSTRAINT "place_cache_rows_is_array" CHECK ("rows" IS NULL OR jsonb_typeof("rows") = 'array');
--> statement-breakpoint
ALTER TABLE "provider_cache" ADD CONSTRAINT "provider_cache_value_is_object" CHECK ("value" IS NULL OR jsonb_typeof("value") = 'object');
--> statement-breakpoint
ALTER TABLE "geocode_cache" ADD CONSTRAINT "geocode_cache_value_is_object" CHECK ("value" IS NULL OR jsonb_typeof("value") = 'object');
