ALTER TABLE "mailboxes" ADD COLUMN "token_lease_until" timestamp with time zone;--> statement-breakpoint
-- Hand-written from here. Fair scheduling (docs/migration/STATUS.md, Phase 4): the heavy jobs of one workspace
-- (finding, researching, writing) run at most two at a time, whatever the worker's own concurrency, so one
-- customer who queues five hundred businesses does not hold every slot while another waits. Graphile runs the
-- jobs of one queue name one after another: each workspace gets two such lanes, and a job is put on one by
-- its id. Mail stays one at a time per workspace, as before. Everything else about the function is unchanged:
-- fixed search_path, qualified names, only a queued job of the caller's workspace, only the task "run_job".
CREATE OR REPLACE FUNCTION public.radar_enqueue(p_job_id text) RETURNS void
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
    queue_name => CASE
      WHEN j.type IN ('send_email', 'sync_mailbox') THEN 'mail:' || j.workspace_id
      WHEN j.type IN ('discover_search', 'investigate_business', 'generate_outreach') THEN 'work:' || j.workspace_id || ':' || (pg_catalog.abs(pg_catalog.hashtext(j.id)) % 2)::text
      ELSE NULL END,
    run_at => j.scheduled_at,
    max_attempts => 1,
    job_key => 'job:' || j.id,
    job_key_mode => 'replace'
  );
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.radar_enqueue(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.radar_enqueue(text) TO radar_app;
