-- The owner of the schema is not a superuser and does not bypass row-level security (docs/migration/STATUS.md,
-- Phase 2). radar_enqueue runs with the owner's rights and reads the jobs table, where row-level security is
-- forced: the owner sees a row there only through this policy. It was first written for whoever ran the
-- migration then; on a database made before radar_owner existed that was the cluster's superuser, so it is
-- written again for the role that owns the schema now.
DROP POLICY IF EXISTS "jobs_owner_reads" ON "jobs";
--> statement-breakpoint
CREATE POLICY "jobs_owner_reads" ON "jobs" FOR SELECT TO CURRENT_USER USING (true);
