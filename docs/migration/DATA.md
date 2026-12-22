# Data: where it lives and how it changes

There is no import of old data. The founder decided on 2026-12-22 to start fresh: nothing from the earlier
SQLite/Turso database is carried over, so there is no importer, no dry run and no reconciliation report. The
old migrations are kept, unchanged and unused, in `drizzle/legacy-sqlite` for the record.

## The database

PostgreSQL 17. One database, one schema history: `drizzle/pg/0000` to `0018`, applied by `pnpm db:migrate`
with the owner's address. The application never migrates.

| Group | Tables | Who can reach it |
|---|---|---|
| A workspace's own data | searches, businesses and their sources, research runs, page versions, evidence, facts, observations, ideas, emails and their events, replies, batches, pipeline, activities, mailboxes, settings, do-not-contact list, removed businesses, offer versions, jobs, usage, cost ledger | Only inside a transaction that names that workspace. The database enforces it (forced row-level security), not the queries. |
| Identity | users, workspaces | Sign-in's own role reads and writes them. The application sees its own workspace's row and people, read-only. |
| Credentials | auth_accounts, auth_sessions, auth_verifications | Sign-in's own role only. The application's role has no rights at all. |
| Shared reference | map and place caches, provider counters, rate-limit counters, worker heartbeats | Every process; holds no customer's data and no readable identity. |
| Product bookkeeping | billing_events | The system scope only. |
| The queue's own | schema `graphile_worker` | The worker's role only. |

## The four roles

| Role | Used by | May |
|---|---|---|
| owner (`radar_owner` locally) | `pnpm db:migrate`, nothing else | Change the schema. No superuser; row-level security binds it too. |
| `radar_app` | the web application, and the worker for the work itself | Read and write one workspace's data per transaction. No schema changes. |
| `radar_auth` | sign-in, inside the web application | Accounts, credentials, sessions, adding a workspace. No workspace data. |
| `radar_worker` | the worker | Run the queue; everything else as `radar_app`. |

The migrations create these as groups without a login. On a hosted database the operator creates one login
per role and makes it a member; locally `pnpm db:migrate` does that.

## Rules a value keeps to

- A moment in time is `timestamptz`, stored in UTC, handled in code as an ISO string. A workspace's clock
  (sending hours, "today") is its own time zone setting, an IANA name.
- Money is US dollars as an exact decimal with six places (`numeric(14,6)`); the cost ledger counts in whole
  millionths of a dollar or whole credits. The currency is in the column's name.
- A JSON column holds the shape its name promises (a list or an object): the database checks it.
- What must be unique is unique within a workspace. An account's email address is unique in the product.
- A page version, a piece of evidence, an offer version and a billing event are written once and never
  changed: the application's role has no right to update them.

## What is kept, and for how long

| What | Kept |
|---|---|
| Page versions (the text and HTML read from a website) | While they are the newest finished research of a business; otherwise `RESEARCH_RETENTION_DAYS` (180), then deleted with the evidence taken from them. |
| Replies | Only messages matched to an email this product sent. No rule deletes them yet. |
| The do-not-contact list | Until the workspace removes an entry by hand. Deleting a business does not remove its address from the list. |
| Rate-limit counters | A day past their window. |
| Sessions | Thirty days, or until sign-out or a new password. |

## Secrets in the database

A mailbox's app password or sign-in token is stored sealed (AES-256-GCM, a key derived from
`MAILBOX_SECRET`), bound to its workspace and address. Changing the secret: see `docs/OPERATIONS.md`,
"What production must have". Passwords of accounts are hashes made by Better Auth. Nothing else secret is
stored: API keys live in the deployment's settings.

## Backup and restore

Local: `pg_dump -h 127.0.0.1 -p 54329 -U radar_admin -Fc radar_dev -f backup.dump`, and
`pg_restore -h 127.0.0.1 -p 54329 -U radar_admin -d radar_dev --clean backup.dump`. Tried once on
2026-12-22 as a dump before the owner of the local database was changed; the restore was not needed and so
not exercised. On a hosted database, backups and restore are the host's feature: test a restore there before
the first customer's data arrives (`CUTOVER.md`, step 4).
