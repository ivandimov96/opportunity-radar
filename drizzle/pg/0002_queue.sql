-- The job queue (docs/migration/STATUS.md, Phase 4). Graphile Worker keeps its own tables in its own schema
-- (graphile_worker), installed by its own migrations before this file runs. This file says who may touch it.
--
--   radar_app     (the web application) may NOT read or write Graphile's tables and may not call add_job.
--                 It asks for a run through radar_enqueue(job id), which accepts only a queued job of the
--                 calling workspace and only ever schedules the one task "run_job".
--   radar_worker  (the worker process) runs the queue: it reads and updates Graphile's tables, and for the
--                 application's own tables it is a member of radar_app, bound by the same row-level security.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'radar_worker') THEN
    CREATE ROLE radar_worker NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT radar_app TO radar_worker;
--> statement-breakpoint
-- The worker's rights on Graphile's own tables are granted after every migration of Graphile, not here
-- (src/db/queue-grants.sql): an upgrade of Graphile may replace a table, and with it what was granted on it.
--> statement-breakpoint
-- Nobody else: not the application role, not PUBLIC.
REVOKE ALL ON SCHEMA graphile_worker FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA graphile_worker FROM PUBLIC;
--> statement-breakpoint
-- The owner of the schema reads the jobs table inside radar_enqueue. Row-level security is forced on that
-- table and its policy is written for radar_app, so the owner needs a policy of its own to see a row at all.
CREATE POLICY "jobs_owner_reads" ON "jobs" FOR SELECT TO CURRENT_USER USING (true);
--> statement-breakpoint
-- Asks the worker to run one job. Called by the application right after it wrote the job's row, in the same
-- transaction, so a job is either stored and scheduled or neither.
--   SECURITY DEFINER: it runs with the owner's rights, because the caller has none on Graphile's schema.
--   search_path is fixed and every name is qualified, so nothing the caller created can be picked up instead.
--   It accepts only a job that exists, is queued, and belongs to the caller's workspace (or the system scope,
--   for the worker's own retries). The task name is fixed: a caller cannot schedule anything else.
CREATE FUNCTION public.radar_enqueue(p_job_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  j record;
BEGIN
  SELECT id, type, workspace_id, scheduled_at INTO j
    FROM public.jobs
   WHERE id = p_job_id
     AND status = 'queued'
     AND (workspace_id = public.radar_workspace() OR public.radar_system());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'radar_enqueue: no queued job % for this workspace', p_job_id USING ERRCODE = '42501';
  END IF;
  PERFORM graphile_worker.add_job(
    'run_job',
    pg_catalog.json_build_object('jobId', j.id),
    -- One email at a time and one inbox read at a time per workspace: jobs of one queue never overlap.
    queue_name => CASE WHEN j.type IN ('send_email', 'sync_mailbox') THEN 'mail:' || j.workspace_id ELSE NULL END,
    run_at => j.scheduled_at,
    -- The job's own row counts its attempts and decides on a retry: Graphile runs each request once.
    max_attempts => 1,
    job_key => 'job:' || j.id,
    job_key_mode => 'replace'
  );
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.radar_enqueue(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.radar_enqueue(text) TO radar_app;
