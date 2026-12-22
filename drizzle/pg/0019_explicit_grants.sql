-- The application's rights on the tables added since 0007, said outright.
--
-- Until now they came from a default ("tables made from here on are granted to radar_app", 0001). A default
-- of that kind belongs to the role that set it: in a database whose first migrations were run by one role and
-- later ones by another (a local database from before radar_owner existed, handed over to it), the later
-- tables got no rights at all, and the application was refused on them: rate limits, offer versions,
-- evidence and billing events. In a database migrated by one owner from the start this file changes nothing.
--
-- Each table gets exactly what its own migration left the application with.
GRANT SELECT, INSERT, UPDATE, DELETE ON "rate_limits" TO radar_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "offer_versions" TO radar_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "evidence" TO radar_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "billing_events" TO radar_app;
--> statement-breakpoint
-- And the default again, for whoever migrates now: tables added later are the application's to read and write
-- unless their migration says otherwise.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO radar_app;
