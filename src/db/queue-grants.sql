-- The worker's rights on Graphile Worker's own schema. Applied by the owner after every run of Graphile's
-- migrations (src/db/migrations.ts), because an upgrade may replace a table and with it what was granted on
-- it. Every statement can be run again without harm.
--
-- Graphile switches row-level security on for its tables and writes no policy: only their owner sees a row.
-- The worker is not the owner (it must not be able to change the schema), so it gets a policy of its own on
-- each of them. Without it the worker starts, finds nothing to do, and says nothing.
GRANT USAGE ON SCHEMA graphile_worker TO radar_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA graphile_worker TO radar_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA graphile_worker TO radar_worker;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA graphile_worker TO radar_worker;
REVOKE ALL ON SCHEMA graphile_worker FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA graphile_worker FROM PUBLIC;
DO $$
DECLARE t record;
BEGIN
  FOR t IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'graphile_worker' AND c.relkind IN ('r', 'p') AND c.relrowsecurity
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'graphile_worker' AND tablename = t.relname AND policyname = 'radar_worker_runs_the_queue') THEN
      EXECUTE format('CREATE POLICY radar_worker_runs_the_queue ON graphile_worker.%I FOR ALL TO radar_worker USING (true) WITH CHECK (true)', t.relname);
    END IF;
  END LOOP;
END $$;
