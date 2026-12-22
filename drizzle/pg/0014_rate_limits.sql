CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
-- Hand-written from here. Shared by the application and the sign-in: both count against it. It holds no
-- workspace's data and no readable identity (the key is a keyed hash), so it is not closed by a policy.
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limits" TO radar_auth;
--> statement-breakpoint
CREATE INDEX "rate_limits_window_idx" ON "rate_limits" USING btree ("window_start");
