# Legacy: the SQLite schema and its migrations

The application ran on SQLite (libSQL, Turso in production) until 2026-12-22. These are its migrations and its
last schema (`schema.sqlite.ts.txt`), kept for reference only. Nothing reads them: the application's database
is PostgreSQL, its schema is `src/db/schema.ts` and its migrations are in `drizzle/pg`.

No data was carried over (the owner's decision: start fresh), so there is no importer.
