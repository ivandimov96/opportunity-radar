-- Hands a local database that the cluster's superuser created over to radar_owner, the role that owns the
-- schema and runs migrations (scripts/pg-local.sh runs this at start for a database not yet owned by it).
-- Nothing is dropped or rewritten: only the owner of each object changes. Safe to run again.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT nspname FROM pg_namespace WHERE nspname IN ('public', 'drizzle', 'graphile_worker') LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO radar_owner', r.nspname);
  END LOOP;
  -- Tables first: a sequence that belongs to a column follows its table.
  FOR r IN
    SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'drizzle', 'graphile_worker') AND c.relkind IN ('r', 'p', 'v', 'm')
       AND pg_get_userbyid(c.relowner) <> 'radar_owner'
  LOOP
    EXECUTE format('ALTER %s %I.%I OWNER TO radar_owner', CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, r.nspname, r.relname);
  END LOOP;
  FOR r IN
    SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'drizzle', 'graphile_worker') AND c.relkind = 'S'
       AND pg_get_userbyid(c.relowner) <> 'radar_owner'
  LOOP
    EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO radar_owner', r.nspname, r.relname);
  END LOOP;
  FOR r IN
    SELECT p.oid::regprocedure::text AS sig, p.prokind FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'graphile_worker') AND pg_get_userbyid(p.proowner) <> 'radar_owner'
  LOOP
    EXECUTE format('ALTER %s %s OWNER TO radar_owner', CASE r.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, r.sig);
  END LOOP;
  -- Types of their own (enums, composites, domains), not the row types of tables.
  FOR r IN
    SELECT n.nspname, t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      LEFT JOIN pg_class c ON c.oid = t.typrelid
     WHERE n.nspname IN ('public', 'graphile_worker') AND t.typtype IN ('c', 'e', 'd')
       AND (t.typrelid = 0 OR c.relkind = 'c') AND pg_get_userbyid(t.typowner) <> 'radar_owner'
  LOOP
    EXECUTE format('ALTER TYPE %I.%I OWNER TO radar_owner', r.nspname, r.typname);
  END LOOP;
END $$;
