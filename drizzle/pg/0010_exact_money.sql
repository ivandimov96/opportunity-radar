ALTER TABLE "ai_usage" ALTER COLUMN "estimated_cost_usd" SET DATA TYPE numeric(14, 6);--> statement-breakpoint
ALTER TABLE "investigations" ALTER COLUMN "cost_usd" SET DATA TYPE numeric(14, 6);--> statement-breakpoint
ALTER TABLE "outreach_drafts" ALTER COLUMN "cost_usd" SET DATA TYPE numeric(14, 6);