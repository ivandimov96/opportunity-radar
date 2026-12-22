# Migration status

The brief is `.agents/skills/Opportunity-Radar-Claude-Code.md`. The founder chose "Full migration now" on
2026-12-22. This file is the resume point: read it, look at the real diff, re-run the checks under
"Baseline" and only then trust what it says.

## The brief, phase by phase (checked 2026-12-22, after the sixth session)

The founder asked for the work to follow the brief's own order. Until then it had followed mine (database,
worker, ledger, sign-in) and left parts of the early phases open. This is each phase against the brief, and
**the rule from here on: the first open line below is the next thing done.**

| Phase | State | Open |
|---|---|---|
| 0. Prove what exists | Done | The legacy fixture and its baseline were removed with the old engine (the founder starts fresh). |
| 1. Separate runtimes | Done | Nothing. Decided, not open: no separate `packages/*` (the boundaries are kept by tests, D80); storage and billing interfaces are built with Phase 8. |
| 2. PostgreSQL and tenants | Done | Nothing. Dropped by the founder's decision: the importer and everything about legacy data. Carried forward: a time zone per workspace (there is none; sending windows need it, Phase 7); a hosted database has never been connected, so the pooled address, the certificate check and the connection budget are rules and tests here, not an observation. |
| 3. Sign-in | Done | Nothing that can be done locally. Not observed: a sign-in at the real Google and Microsoft with these changes (the mailbox consent now sends a PKCE challenge; Microsoft accepts one from a web application, but this exact request has not gone to it). Dropped by the founder's decision: legacy password formats and existing sessions (there are none to carry over). |
| 4. Jobs, costs, recovery | Done except the split | Still one job per stage of the journey (six), each now with a typed, versioned contract. The finer units the brief lists are cut where their phase rebuilds them: research into reading and analysing (Phase 5), checking as a step of its own (Phase 6), delivery and reconciliation (Phase 7). Not proven by a test: SIGTERM while a job is in hand (the start-up test proves a clean stop of an idle worker). |
| 5. Discovery and research | Done except what is named | Not rechecked: the bundled place data (GeoNames ids, dataset version, attribution) and the breadth of the map-search fixtures, both from before the migration. Not built: how long page versions are kept (with storage, Phase 8); telling two branches in the same town apart. |
| 6. AI pipeline and review | Done locally | Not run against a model: the writer's and the checker's instructions as they now stand (`outreach-15`, `check-4`, `research-8`). The contract tests prove what the code refuses whatever a model answers; how well a model writes within them needs the paid run the founder approves. The research answer is still one call (facts, observations and the idea together), not split into extract and qualify calls. |
| 7. Sending, inbox, follow-ups | Done except what is named | Not built: mailboxes over Microsoft Graph or the Gmail API (the product sends and reads over SMTP and IMAP only, so their cursors and callbacks do not apply); a lookup of an unknown outcome that runs by itself (it happens when the attempt is taken up again and when Retry is pressed); the time zone in the dashboard's "today" and in follow-up dates (sending hours, the daily limit and weekdays use it); a record of test emails (they are capped). The unsubscribe link is in the email's headers, for the mail program's own button; no sentence is added to the body (decision D55 stands until the founder changes it). Not observed against a real mailbox: any of it. |
| 8. Storage, billing, monitoring, hosting | Partly, and said so | Built: retention of stored pages, billing events behind a switch, a redacting operational log, queue figures, the CI workflow, hosting files. Not built: a storage service beside the database (page text and HTML live in PostgreSQL, which both processes reach; a local folder would not be shared between two hosts, and an object store is a purchase); checkout and the customer portal (no merchant account, no prices: the founder's to decide); Sentry and PostHog (no account; the log is clean without them). Not run: the CI workflow on GitHub and `railway.json` on Railway (written from their documentation as remembered, not checked against the live services). |
| 9. Required proof | Done locally; see the table below | Rows that need old data are not applicable (there is none). Rows about Microsoft Graph are not applicable (not used). The browser journey covers sign-in, the offer, a search, review, approve, a captured send and the pipeline; it does not replay a fixture reply through the browser (that is proven at the level below, `autopilot.test.ts` and `mail.test.ts`). |
| 10. Hand-over | Done | README, `DATA.md`, `CUTOVER.md` (with the provider list), the foundations section of `docs/ARCHITECTURE.md`. The older sections of ARCHITECTURE.md and of OPERATIONS.md below their first parts still describe some things as they were before the migration; the new sections say which is current. |

**Phase 1, what was closed on 2026-12-22 (seventh session):**
- The worker loads nothing of the web framework. Finding a request's workspace moved to
  `src/lib/request-workspace.ts`, which only the web application imports; `tests/unit/worker-imports.test.ts`
  follows every import from `apps/worker/main.ts` and fails on the first `react` or `next` it reaches.
- Settings are checked per process with Zod (`src/lib/runtime-env.ts`, decision D80): the worker refuses to
  start without what it needs and says which setting by name; the web application prints the same at start.
  Neither may hold the owner's address in production.
- Commands: `pnpm dev` (both), `dev:web`, `worker`, `db:pg:start|stop|reset|status`, `db:migrate`,
  `db:generate`, `db:seed` (28 fictional businesses; tried on a throwaway database), `db:studio`, `lint`,
  `typecheck`, `test`, `test:pg`, `test:e2e`, `build`, `verify` (typecheck, lint, tests, build).
- Found by the linter and fixed: reordering a pipeline column built its statements outside the transaction
  meant to hold them (`src/lib/pipeline/prospects.ts`), so a column could be left half renumbered.

**Phase 1, finished on 2026-12-22 (eighth session):**
- Lint now includes the Next.js rules and the rules of hooks (`@next/eslint-plugin-next`,
  `eslint-plugin-react-hooks` 5: the `eslint-config-next` bundle still cannot be installed, a dependency of
  it is missing from the registry). The 33 unused names are removed; a warning fails `pnpm lint`.
- The boundaries are tests (`tests/unit/boundaries.test.ts`): shared code uses the web framework in five
  named files only; no client component reaches the database, a provider SDK, the settings or a secret.
- The worker has a real build (`pnpm build:worker`, esbuild, one file; fails if it reaches React or Next.js)
  and a start-up test (`pnpm worker:smoke`). The browser tests run the built worker.
- A clean copy (only what git would hold, no settings file, installed offline from the lockfile) passes
  type check, lint, both builds and the worker's start-up test.
- Found and fixed on the way:
  - A clean stop of the worker ended as "killed by signal": Graphile re-sent the signal to its own process,
    so the worker's clean-up never ran. The worker handles the signals itself now and exits with 0.
  - Leftovers of the old database in the running code: the settings `DATABASE_PATH`, `TURSO_*`,
    `DATABASE_SNAPSHOT`, and three screens that decided "this deployment keeps nothing" from the Turso
    setting. On a hosted PostgreSQL deployment the pipeline would have been read-only and a warning shown.
  - The stage menu on a business page could fall back to the earlier stage after a save, though the move
    was saved (an unkeyed menu and the form's own reset). This was the "stage move" race of the browser tests.
- Checks: `pnpm verify` parts all pass: type check, lint (0 problems), 409 tests in 61 files, both builds,
  worker start-up test, 11 browser tests (three runs in a row).

**Phase 2, done on 2026-12-22 (ninth session).** The section of the brief was read again line by line against
the code first; that found more than the four points listed before. Migrations 0007 to 0013.

| What the brief asks | What was done | Proof |
|---|---|---|
| A non-owner runtime role; migrations, sign-in, queue and tenant data under separate authority | Four roles. `radar_owner` owns the schema and migrates: no superuser, no BYPASSRLS (locally too, `scripts/pg-local.sh`; an existing local database is handed over, nothing dropped). `radar_app` runs the application. `radar_worker` runs the queue. `radar_auth` (new, 0009) is the only one that can open credentials, sessions and links; the application's role has no rights on them, sees only its own workspace's row and people, and cannot make, change or remove a workspace or an account. | `tests/pg/tenant-isolation.test.ts` (owner, application and sign-in roles, each tried with its real login) |
| Bootstrap membership from the signed-in person, no arbitrary workspace | The session is resolved by the sign-in's role on its own connection (`src/lib/auth/db.ts`); the workspace is the account's own column, never a value from the request. | `better-auth.test.ts`, `tenant-isolation.test.ts` |
| Fail closed on missing context | The fallback to the first workspace is gone. `workspaceId()` throws `NoWorkspaceError`; a statement sent anyway reads and writes nothing. Scripts name their workspace (`src/lib/script-workspace.ts`), tests say their default (`tests/setup.ts`). | `tests/integration/no-workspace.test.ts`; the browser tests' server log is clean |
| Scoped unique indexes | Five were global: job keys, ledger request keys, both Message-ID indexes and the do-not-contact value. **Fault fixed:** a do-not-contact entry was silently not stored for a second workspace that added an address another workspace had already listed. | `tests/integration/tenant-keys.test.ts`, with a check over every unique index in the schema |
| A search snapshots its inputs and the offer's version | `offer_versions` (0011): the offer as it stood, stored once per content, never changed (the database refuses an update). A search names one, its businesses keep it, research, emails and the reply reader take what is sold from it; who is writing stays current. Researching a business again moves it to the current offer; the business page says when the offer was edited since. | `tests/integration/offer-versions.test.ts` |
| Same domain across workspaces; branches on one domain | Two workspaces keep their own copy (was so). **Fault fixed:** two branches of one company in different towns were merged because they share a website or a phone number. | `tests/integration/tenant-proof.test.ts` |
| Index real access patterns | Every list and lookup index leads with the workspace; added: due emails, emails of a batch, "written to already", sent today, replies by date, pipeline column order, next actions, job lists, searches and batches by date, which searches found a business, pages of one research run (0012). Dropped: four single-column indexes no query could use under row-level security. | the migration; all tests |
| Decimal or integer money, explicit currency | The three cost columns were floating point: now `numeric(14,6)` US dollars, the currency in the column's name (0010). The ledger already counted in millionths. | all tests |
| Validate JSONB | 32 check constraints: a list column holds a list, an object column an object (0013). | `tenant-isolation.test.ts` |
| List the global tables | Seven shared tables (map and place caches, the product's counters, the worker's heartbeat) and the identity tables; a test fails if a table is neither closed by a forced policy nor on that list. | `tenant-isolation.test.ts` |
| Tenant proof for jobs, exports, downloads | Jobs: a job carrying another workspace's business id fails and changes nothing; lists, retry and cancel were proven before. Exports: proven before (`workspace-isolation.test.ts`). Downloads: there are none (the CSV export is the only file the product hands out). | `tenant-proof.test.ts`, `workspace-isolation.test.ts`, `workspace-outreach.test.ts` |
| Pooled address for the web, direct for migrations and the queue; verify TLS; never DDL from a request | Production refuses to start with a database address that does not ask for a checked, encrypted connection, with a worker address that goes through a pooler, or with the owner's address in a running process. Pools are bounded (8 application, 3 sign-in, 10 for the queue library). | `tests/unit/runtime-env.test.ts`. **Not observed on a hosted database: none has been connected.** |

Checks at the end: `pnpm verify` passed as one command: type check, lint, 429 tests in 65 files, both builds,
the worker's start-up test, 11 browser tests. Nothing external happened.

The local development database was backed up before its owner changed
(`data/private/radar_dev-before-owner-2026-12-22.dump`, not in git): its one account, mailbox and settings are intact.

**Phase 3, done on 2026-12-22 (tenth session).** Read again line by line against the code first. Migration 0014.

| What the brief asks | What was done | Proof |
|---|---|---|
| Rate limits for authentication and expensive actions | Counted in the database (`rate_limits`, `src/lib/rate-limit.ts`): one statement counts and decides, so a burst cannot slip past, and every process sees the same number. Sign-in: per address and per network address; Better Auth's own limiter uses the same store. Per account: starting searches, importing, exporting, subject suggestions, inbox checks, connecting and testing a mailbox, test emails. Keys are keyed hashes: no address or account id is stored. Research and email writing were already bounded by the plan, the budget and one job per business. | `tests/integration/rate-limit.test.ts` |
| Authenticated encryption, versioned keys, no custom cryptography | `src/lib/secret-box.ts`: AES-256-GCM with an HKDF-derived key (node:crypto), a stored value names its key, `MAILBOX_SECRET_OLD` keeps earlier secrets for reading, and a value read under an old key is sealed again under the current one. Each value is bound to its workspace and address: copied to another row it does not open. The earlier form is still read. | `tests/unit/secret-box.test.ts`, `mailbox.test.ts` |
| Sign-in grants separate from mailbox grants | The tokens Google and Microsoft hand over with a sign-in are thrown away, not stored (and would be encrypted if one ever were). Mail access is asked for by name in a flow of its own. | `better-auth.test.ts` |
| Mailbox consent: least privilege, state, PKCE, trusted redirects, verified binding, protected storage, serialized refresh, revocation, reconnect | State tied to the browser and the account (was so); PKCE S256 added; the redirect is the site's own fixed address; the address Microsoft names is accepted only after both connections opened with the new token (was so); renewal is one at a time in a process and, across processes, under a database lock with the token as stored at that moment; a withdrawn consent shows "sign in again" (was so); removing a mailbox deletes what was stored and says where access can be withdrawn at Microsoft (Microsoft offers an application no call to revoke one grant). | `tests/integration/mailbox-consent.test.ts`, `mailbox.test.ts` |
| Authorize every action, route, export, background task | Read from the source: all 45 workspace actions start with `requireOwner()`, the visitor actions are a named list of five, every route asks who is signed in except the five that are the sign-in itself. The export also refuses a member. Jobs run as their own workspace (Phase 2). | `tests/unit/authorization.test.ts` |
| Caches scoped and cleared on logout | The one-minute memory of a session's workspace is dropped at sign-out; answers to signed-in requests are `private`, not `public`, for caches along the way. | source; `authorization.test.ts` |
| No sensitive data in URLs, props, errors, logs | An email address and a name typed into a sign-in form no longer travel in the page's address: a ten-minute httpOnly cookie carries them. No stored secret is selected into a page. | `e2e/journey.spec.ts` (accounts) |
| Test reset, logout, OAuth denial, duplicate identity, unverified email, revoked access | Reset, logout, duplicate identity and unverified email were proven before; added: a cancelled or forged answer from Google makes no account and no session, and an ended session or a removed account opens nothing. | `better-auth.test.ts`, `password-reset.test.ts`, `account-emails.test.ts` |

**Phase 4, done on 2026-12-22 (eleventh session)**, on top of the worker, the queue wrapper and the ledger of the
earlier sessions. Migration 0015.
- **Website reading is in the cost ledger**: a credit is set aside before every attempt and settled by the
  answer (spent, given back after a refusal, or "not known" after no answer or a server error). The monthly
  budget is now the product's, over every workspace; before, each workspace was checked against its own
  count. `tests/unit/firecrawl.test.ts` (also two requests racing for the last credit).
- **Job contracts** (`src/lib/jobs/contracts.ts`): every payload is checked against a versioned schema when
  queued and when run; it holds ids and short instructions only. A version a worker does not know is left
  for one that does, without counting the try (two releases side by side during a deploy).
- **Fairness**: two work lanes per workspace for finding, researching and writing; mail one at a time per
  workspace (was so). `tests/pg/worker.test.ts`.
- **After a failure**: the wait doubles, is spread by a quarter either way, and follows a provider's
  Retry-After (capped at fifteen minutes); a finite number of tries, then failed for a person to look at.
- **No transaction is held during an outside call**: renewing a Microsoft token uses a thirty-second lease on
  the mailbox's row instead of a lock in a transaction.
- **Recovery**: a job held by a worker whose process is gone is put back by the next worker's round and ends
  once; one held on another machine only after fifteen silent minutes. `tests/integration/job-recovery.test.ts`.
- **Figures** on the System page: due and not started, how long the oldest has waited, waiting for another
  try, running, and per kind of job over 24 hours: finished, failed, needed more than one try.
- Checks: 462 tests in 70 files, type check and lint clean.

**Phase 5, done on 2026-12-22 (eleventh session).** What existed was mapped first: the address guard, robots,
deterministic text extraction, quote checking and stored pages were there; a fact was not tied to a page
version, and the quote check was loose. Migration 0016.
- **A quote is the page's own words at a known place** (`src/lib/research/evidence.ts`). Accepted only when it
  is on the cited page word for word (white space and typographic marks aside; before, another case or a
  shortened middle passed). What is stored is the slice of the source with its start and end, the page
  version it came from and that version's digest. `tests/unit/evidence.test.ts`.
- **A page row is a version of a page**: written once, with the digest of its text, how the text was extracted
  and the language it declares; the database refuses an update of a page or of evidence.
- **Checked again before use**: an email is written only from quotes whose page version is still there and
  still says the same at the same place. `tests/integration/evidence.test.ts`.
- **Requests this process makes itself** (robots.txt) are checked at the moment of connecting, hop by hop,
  redirects only within the same site. A mail server typed in by hand is checked before every connection,
  not only when it is first saved. `tests/unit/url-guard.test.ts`.
- **A business without an email address can still be researched** when a person asks for it; only research
  that runs on its own stops early. A missing contact stays its own state (`no_contact`).
- **Research is two steps in one job**: reading leaves the page versions behind, and a second try of the same
  job starts at the analysis without reading, or paying, again. `tests/integration/pipeline.test.ts`.
- Checks: all tests pass, type check and lint clean.

**Phase 6, done on 2026-12-22 (eleventh session).** The writer, the fixed checks, the independent check that
lists statements itself, and two bounded attempts existed. Added, with `tests/unit/email-contracts.test.ts`:
- **A first email has 45 to 75 words, both included, or it is refused** (before: refused only under 25 or over
  95). Words are counted as a reader counts them; a language written without spaces by its own segmentation;
  where that cannot be done the length is "not known" and a person looks.
- **Every claim is stored with its place in the body and the evidence rows behind it.** A claim that cannot be
  pointed at in the text is refused.
- **The brief's regression example is three fixed rules**: "only" claims, absence claims and loss claims are
  refused in code, whatever the model's check says. A pass by the checker never undoes a code failure.
- **The checker's list is compared with the writer's**: a statement the writer did not list, one the two rest
  on different evidence, a "supported" that names no evidence in the pack, and "overstated" all hold the email.
- **A check that did not run is a result of its own** (provider down, refusal, unreadable answer, budget): the
  email waits for a person and is not written again for that reason.
- **Recorded with every result**: the versions of the writer's and the checker's instructions, of the answer
  shape and of the fixed checks, and how long the check took.

**Phase 7, done on 2026-12-22 (eleventh session).** Existing and kept: an email is claimed once before it is
handed over, an attempt without a known outcome is looked up in the Sent folder, replies stop follow-ups, an
opt-out is recognised by fixed rules before any model reads the reply, the inbox cursor is UIDVALIDITY and UID.
Added (migration 0017), with `tests/integration/send-decision.test.ts` and `tests/unit/zoned.test.ts`:
- **One decision function** (`src/lib/outreach/decision.ts`): allowed, needs review or blocked, with reason
  codes and the version of the rules (`src/lib/outreach/policy.ts`). The autopilot and the moment of sending
  ask it; a person may go ahead on "needs review", the product never does.
- **Two deployment switches**: `SENDING=off` stops everything; sending on its own needs `AUTOMATIC_SENDING=on`,
  the owner's recorded go-ahead (dated, ninety days, taken back with the setting, with a log) and a kind of
  mailbox it is allowed from (not Gmail or Microsoft unless the operator widens it). A setting alone sends nothing.
- **Country rules, as far as they are recorded**: where nothing is known, or consent is needed, the product
  does not send on its own; a person may. No claim of compliance anywhere.
- **The approval is of exact content**: recipient, text, step, offer version and evidence, as a digest. An
  email that is not what was approved does not leave. One email per business and step can be on its way or
  out (a unique index); one answer per reply.
- **F3, F4, F5 closed**: Retry looks in the Sent folder first and sends nothing when the email is there; a
  timed-out send is "unknown", not "failed and sendable"; the sending hours and the go-ahead are asked again
  at the moment of sending (an email the product passed on goes back to waiting when its go-ahead is gone).
- **What is known about a sent email** is its own field: pending, held, dispatching, accepted, rejected,
  bounced, canceled, unknown. "Accepted" is not "delivered".
- **The unsubscribe link**: a signed token per email, nothing about the recipient in it; opening it changes
  nothing, pressing the button (or the mail program's one-click) puts the address on that workspace's list
  and takes out everything not yet sent to it.
- **A time zone per workspace** for sending hours, the daily limit and weekdays, daylight saving included.

**Phase 8, as far as it goes without buying or signing up for anything (eleventh session).** Migration 0018.
- **Retention** (`src/lib/research/retention.ts`): a research run that a newer one replaced is deleted after
  `RESEARCH_RETENTION_DAYS` (180) with its page versions; the newest finished run of a business stays. The
  evidence goes with the pages, and a fact without evidence is left out of emails.
- **Billing behind a switch** (`src/lib/billing`, `/api/billing/webhook`): off by default, and then the address
  does not exist. On, a signed event sets a workspace's plan: the signature is over the exact bytes received
  and recent, an event is applied once, an older one arriving late changes nothing, and the customer must be
  one a workspace holds. No price or product id in the code. Plans limit use whether or not anyone pays.
- **The operational log is cleaned** (`src/lib/log.ts`): no address, secret, token, connection string, query
  of a link or long text; a job's line carries its id, kind and workspace.
- **CI** (`.github/workflows/ci.yml`): read-only permissions, frozen lockfile, PostgreSQL 17 as a service,
  type check, lint, tests, both builds, the worker's start-up test, browser tests. No deploy, no schedule, no key.
- **Hosting files**: `vercel.json` builds the web application only; `railway.json` builds and starts the
  worker, one instance, ten minutes to finish what it holds before it is stopped.
- Tests: `tests/integration/billing-and-retention.test.ts`, `tests/unit/log.test.ts`.

**Phases 9 and 10, done on 2026-12-22 (eleventh session).**

`pnpm verify`, run as one command at the end: **passed**. Type check clean, lint 0 problems, **509 tests in 78
files passed, 0 failed, 0 skipped**, both builds, the worker's start-up test, **11 browser tests passed**.
External effects: **none**. No deploy, no provisioning, no paid call, no real email, no remote database, no
push. Every outside service in the tests is stood in for; all mail went to the in-memory mailbox.

**The scenario** (`tests/integration/scenario.test.ts`): workspace A finds six listings that are five
businesses (one verified opportunity, one honest "no", one resting on a made-up quote, one with hidden
instructions for a reading machine, one whose address is on the do-not-contact list); workspace B holds the
same website with its own research and approves nothing. Exactly: A 5 businesses, 2 qualified, 2 emails
written, **1 captured send**, 0 to the suppressed address; B 1 business, 1 email written, **0 sends**.
Found by writing it: text a visitor cannot see (`display:none`, `hidden`) was read as part of the page. It
is left out now.

| Scenario of the brief | Result | Where |
|---|---|---|
| Fresh install | Pass | A clean copy (only what git would hold, no settings) type-checks, lints, builds both processes and passes the worker's start-up test (Phase 1); migrations 0000 to 0018 apply to an empty database in every test run |
| Existing data | Not applicable | The founder starts fresh: no import |
| Account migration | Not applicable for old accounts; identity collisions pass | `better-auth.test.ts`: an address never opens an account made another way |
| Tenant isolation | Pass | `tests/pg/tenant-isolation.test.ts` (a reused connection, forged ids, the owner's and the sign-in's own roles), `no-workspace.test.ts`, `tenant-keys.test.ts`, `tenant-proof.test.ts`, `workspace-isolation.test.ts` (lists, exports), `workspace-outreach.test.ts` (jobs) |
| Discovery | Pass, as far as fixtures go | `engine.test.ts`, `google-maps.test.ts`, `dedupe.test.ts`, `tenant-proof.test.ts` (branches). A cancelled search and ambiguous place names were not added to in this migration |
| Research | Pass | `evidence.test.ts` (fake quotes, wrong source, changed page), `url-guard.test.ts` (unsafe addresses, redirects), `scenario.test.ts` (hidden instructions), `pipeline.test.ts`. Oversized content: the size cap existed and was not retested |
| Qualification | Pass | `scenario.test.ts`, `pipeline.test.ts`: one idea for a good fit, none for a poor one; a missing email is its own state |
| Writing | Pass | `email-contracts.test.ts`: 44 and 76 fail, 45 and 75 pass; `outreach-validate.test.ts`: second question, praise, greeting, near-copies |
| Verification | Pass | `email-contracts.test.ts`, `outreach.test.ts`: an unsupported or omitted claim fails though the writer listed it; a check that did not run holds the email; an edit resets the approval |
| Queue | Pass | `tests/pg/worker.test.ts` (duplicates, two workers, cancelled, not due), `job-recovery.test.ts` (a dead worker, retries, unknown versions), `pipeline.test.ts` (cut short between steps). Not tested: SIGTERM with a job in hand |
| Budget | Pass | `ledger.test.ts`, `firecrawl.test.ts`: two racing for the last unit, a settlement repeated |
| Sending | Pass | `send-decision.test.ts`: no approval, a go-ahead that ran out, sending switched off, a Gmail mailbox, a suppressed address, the kill switch; one valid send runs once |
| Recovery | Pass for SMTP | `send-decision.test.ts`, `mail.test.ts`: accepted then the connection breaks: zero further sends, "unknown" until the Sent folder answers. Microsoft Graph: not applicable |
| Inbox | Pass, as before the migration | `mail.test.ts`, `autopilot.test.ts`: a reply against a waiting follow-up, opt-out, bounce, auto-reply, UIDVALIDITY. Not re-examined in depth in this migration |
| Billing and data | Pass | `billing-and-retention.test.ts` (bad signature, repeated and reordered events, deletion with its evidence), `log.test.ts` (redaction). Missing storage objects: not applicable, there is no object store |
| Browser regression | Pass | `e2e/journey.spec.ts`, 11 tests, on a fresh database with the built web application and the built worker |

**Model quality is not proven by any of this.** The contract tests replay fixed answers through the real
checks: they show what the code refuses whatever a model says. How well the writer and the checker do their
work needs the paid run in `CUTOVER.md`, decision E: three businesses, about $0.50, nothing sent; read for
false claims, quotes that are not on the page, emails that were held and why, and what one usable email cost.

**What stays open, in one place**
- Not run against anything real: the model under the current instructions; Google and Microsoft sign-in and
  the Microsoft mailbox consent as they now are; a hosted database; CI on GitHub; the worker on a host.
- Not built: mailboxes over Microsoft Graph or the Gmail API; a storage service beside the database; checkout
  and a customer portal; Sentry and PostHog; an unknown outcome looked up by itself on a schedule; the time
  zone in the dashboard's "today" and in follow-up dates; separate extract and qualify calls to the model;
  finer job units than six; telling two branches in one town apart.
- Known costs of the design: three round trips per statement; the request guard asks the database on every
  request. Neither was measured against a hosted database.
- Production runs the old code and cannot be deployed from this tree until `CUTOVER.md` is followed.
- The work is one commit on the branch `foundations-migration` (2026-12-22, by the founder's word). It is not
  pushed, not merged into `main` and not deployed.

**Next exact action:** the founder's decisions A to G in `docs/migration/CUTOVER.md`. Nothing else is queued.

**Where it stands (2026-12-22, end of the second session):** the application runs on PostgreSQL. SQLite and
libSQL are gone from the running code. Every statement goes through a restricted database role and names its
workspace; row-level security is in force on all 24 tenant tables. Sign-in, the job queue and everything else
are still the old implementations, now on the new database. Nothing external happened: no deploy, no
provisioning, no paid call, no email, no remote database, no commit.

**Checks at this point**

| Command | Result |
|---|---|
| `pnpm typecheck` | clean |
| `pnpm test` | 369 passed, 54 files, every test on a real PostgreSQL 17 database of its own, through the restricted role |
| `pnpm test:e2e` | 12 passed, on a fresh `radar_e2e` database |
| `pnpm dev` | starts the local cluster, migrates `radar_dev`, serves on :3000 |

**The founder's decisions of 2026-12-22**

- **Full migration, as the brief describes.**
- **Start fresh.** No existing data is carried over ("there is no production data that we need"), and "remove
  everything". Done locally: every SQLite file and backup in `data/` was deleted. Production (Vercel and Turso)
  was not touched: the brief forbids it and this computer has no access to it. So there is no importer, no
  conversion of passwords and no moving of sealed mailbox passwords.
- Kept by my recommendation: the do-not-contact list of the old development database, exported to
  `data/private/do-not-contact-2026-12-22.csv` (19 entries; ignored by git and by deployments), to be loaded
  into the new system so those people are still not written to.

**Third session (2026-12-22): the worker.** Phase 4 is under way and its core is proven.

| Command | Result |
|---|---|
| `pnpm test` | 377 passed, 55 files (8 of them the worker, on a real database) |
| `pnpm test:e2e` | 12 passed |
| `pnpm dev` | web application and worker as two processes; the old drain address answers 410 |

- **A process of its own** (`apps/worker/main.ts`, `pnpm worker`) on Graphile Worker 0.18.1, with its own
  database role (`radar_worker`: no DDL, no BYPASSRLS, bound by the same row-level security). It stops cleanly
  on SIGTERM. `pnpm dev` starts it beside the web application (`scripts/dev.sh`); `pnpm dev:web` and
  `pnpm worker` run each alone.
- **Stored and scheduled together.** `enqueueJob` writes the job's row and calls `radar_enqueue(job id)` in one
  transaction (`drizzle/pg/0002_queue.sql`). That function is the application's only way into the queue: it
  runs with the owner's rights, has a fixed search path, accepts only a queued job of the calling workspace
  and schedules only the task `run_job`. The application role cannot read Graphile's tables or call `add_job`.
- **A task may run twice; a job may not.** `run_job` carries the job's id and nothing else. `claimJob` turns
  queued into running in one statement; whoever loses does nothing. Proven with a repeated announcement and
  two workers at once.
- **One email and one inbox read at a time per workspace**: those jobs share a Graphile queue named after
  their workspace. (Before: one at a time for the whole product.)
- **Retries are decided by the job's own row** (attempts, backoff) and scheduled again from there; Graphile
  runs each announcement once.
- **The scheduler is a task once a minute** (`scheduler_tick`), not a timer in the web process.
- **The switch.** `JOB_RUNNER=graphile` (set by `pnpm dev` and `pnpm worker`) puts the worker in charge: the
  loop inside the web process does not start, `kickWorker` does nothing, `/api/jobs/drain` answers 410, and
  the old `src/worker.ts` refuses to start. Without it (the tests of the old path, `pnpm test:e2e`) the old
  loop runs and the new worker refuses to start. Never both.
- **Graphile's schema is its own** (`src/db/migrations.ts`: its migrations first, ours second, then the
  worker's rights on its tables from `src/db/queue-grants.sql`, repeated after every Graphile migration).
  Found on the way: Graphile switches row-level security on for its tables without a policy, so a worker that
  is not their owner starts, sees nothing and says nothing. It has a policy of its own now, and a test.

**Fourth session (2026-12-22): one runner.** The browser tests pass with the worker doing the work (the
journey that searches, researches, approves and sends included), and the old path is deleted:
`src/worker.ts`, the loop in `src/lib/jobs/worker.ts` (`startWorker`), `tick.ts`, `kick.ts` and every call of
it, `/api/jobs/drain` and its rule in `src/proxy.ts`, `.github/workflows/run-jobs.yml`, the cron in
`vercel.json`, the settings `EMBEDDED_WORKER`, `CRON_SECRET` and the switch `JOB_RUNNER`. A search of the
code for all of those names finds nothing. `drainQueue` stays as a plain loop for tests and one-off scripts.

- The worker writes a heartbeat (`worker_heartbeats`, migration 0003); the System and Settings pages show
  "running · n active" from it, or "not running".
- `src/lib/app-env.ts` and `scripts/check-env.ts` speak of `DATABASE_URL`, `DATABASE_OWNER_URL` and
  `WORKER_DATABASE_URL`: a database that is not on this computer is refused outside production, and
  production is warned when the application would connect as an owner.
- Checks: `pnpm test` 377 passed (56 files); `pnpm test:e2e` 11 passed (the twelfth tested the drain address
  and went with it); `pnpm typecheck` clean.

**Fifth session (2026-12-22): the cost ledger (decision D78).** `spend_ledger` (migration 0004, a tenant table
with the system scope for the product's budgets), `src/lib/spend/ledger.ts`, wired into every AI call and
every paid search page; "Costs to decide" on the System page for outcomes nobody knows. Proven in
`tests/integration/ledger.test.ts` (12 tests): two steps racing for the last of a budget, twenty at once,
double settlement, release, unresolved, a month against an allowance that does not renew, per-workspace
rows. A guard test in `tests/pg` now fails if a table with `workspace_id` has no forced row-level security.
`pnpm test`: 390 passed (57 files). Not wired: Firecrawl (see D78).

**Sixth session (2026-12-22): sign-in by Better Auth (decision D79).** `better-auth` 1.7.31;
`src/lib/auth/better.ts` (the instance), `accounts.ts` (which workspace and role a new account gets),
`tables.ts` (Better Auth's view of the tables), `social.ts` and the routes under `src/app/auth/` (Google and
Microsoft, on the addresses already registered), `index.ts`, `reset.ts`, `verify.ts` rewritten on it;
`src/proxy.ts` asks the database. Migrations 0005 (its tables) and 0006 (the old `sessions`,
`password_resets`, `email_verifications`, `users.password_hash`, `users.email_verified_at` dropped). Deleted:
`src/lib/auth/google.ts`, `microsoft.ts` (the hand-written exchanges), the cookie signing in `token.ts`.
Finding F6 (Google opened an account by its address) and F7 (session ids readable in the database were the
cookie's own secret) are closed. `pnpm test`: 398 passed (58 files); `pnpm test:e2e`: 11 passed.

Not done of Phase 3: rate limits kept in the database (the forms count in memory, per process); a test that
makes the real HTTP round trip against a stand-in provider; caches cleared on switching workspace (an account
has one workspace today).

**Next exact action:** the rest of Phase 4, then Phase 7 (the sending rules).
1. Firecrawl in the ledger: one reservation across a research job.
2. `apps/worker` free of web-only imports (`src/lib/workspace.ts` imports `react` and `next/navigation`,
   which the worker loads today); a readiness check; queue age on the System page.
3. Outside this code and for the owner at cutover: the repository secret `CRON_SECRET` and variable `APP_URL`
   on GitHub and `CRON_SECRET` on Vercel are no longer used.
4. Phase 3, Better Auth.

## What changed in the second session

- `src/db/schema.ts` is the PostgreSQL schema (35 tables; `workspace_id` on the 24 tenant tables with the
  transaction's workspace as its default; instants as `timestamptz`, ISO strings in code). The SQLite schema
  and its 26 migrations moved to `drizzle/legacy-sqlite/`.
- `drizzle/pg/0000_initial.sql` (generated) and `0001_roles_and_rls.sql` (written by
  `scripts/migration/gen-pg-rls.py`, reviewed): role `radar_app`, policies, 25 same-workspace references, the
  product's own workspace row.
- `src/db/client.ts`: node-postgres. `getDb()` wraps every statement in `begin; set scope; statement; commit`;
  `inTransaction` and `batch` for statements that belong together; `migrateDatabase` for the owner only.
  `src/db/scope.ts`: the workspace and the system scope of the running code. `src/db/migrate.ts`:
  `pnpm db:migrate`.
- About 425 query calls rewritten by script (`.get()` → `.then(firstRow)`, `.all()` and `.run()` dropped),
  9 `db.batch` → `batch(...)`, the SQLite-only SQL ported (`json_extract`, `substr` on a date, `LIKE` → `ILIKE`).
- Tests: `tests/global-setup.ts` starts the cluster and migrates a template; `tests/helpers.ts` gives each test
  a database copied from it and an `ownerDb()` for arranging and checking across workspaces.
- `scripts/pg-local.sh`, `package.json` (`predev`, `db:migrate`, `db:generate`, `db:pg:*`), `playwright.config.ts`.

## What the switch found and fixed

These were invisible on SQLite and are fixed now:

- **F1, the shared do-not-contact list**: per workspace, enforced by the database.
- **The scheduler applied the first workspace's follow-up settings to every customer** and read all
  workspaces in one go. It now takes one workspace at a time, each with its own settings
  (`src/lib/jobs/scheduler.ts`). This is an intentional change of behaviour.
- **A new account's first page was decided by reading its workspace from outside it** (`landingAfterSignIn`),
  and its first setting was written the same way. Both now act as that workspace.
- **A renewed Microsoft mailbox token was saved from whatever workspace held the connection**; now from the
  mailbox's own.
- **A text setting that looks like a number or JSON came back as a number** (the postal code "78701" was
  dropped): JSON was decoded twice, by the driver and by the query layer. Pinned by a test in `tests/pg`.
- **A query returned unawaited from `runInWorkspace` ran outside its workspace.** The scope helpers now await
  inside. Worth knowing when writing new code: build and await a query inside the scope it belongs to.
- **A deadlock**: finding the signed-in user waited for the workspace of the request, which waited for the
  signed-in user. That lookup now runs with no workspace (`runUnscoped`).
- An email of one workspace filed under another's batch (a shape old data could have) can no longer exist.

## Known debts of this checkpoint

- **Each statement costs three round trips** (open with scope, statement, commit). Fine on one machine, slow
  against a hosted database in another region. Blocks of statements should move into `inTransaction`, the hot
  pages first. Not measured against Neon.
- **The workspace of a session is remembered for a minute** by its cookie (`src/lib/workspace.ts`), to spare a
  lookup per statement. It is not a permission; `requireOwner` still checks the live session.
- **The fallback to the first workspace is still there** for code that names none (scripts, tests, pages
  without a session such as the legal pages). The database fails closed; the application-level fallback does
  not yet. It goes when the worker and the scripts name their workspace.
- **The system scope opens `jobs`, `ai_usage` and `workspace_usage`** to the product's own bookkeeping. It
  should shrink to nothing once Graphile owns the queue and the budget has its ledger.
- **Production cannot be deployed from this tree**: it needs a PostgreSQL address and has none. `vercel.json`,
  the GitHub workflow and the settings on Vercel still describe the old setup. That is the cutover, owner-run.
- **Settings names** `DATABASE_PATH`, `TURSO_*` and the checks about them (`src/lib/app-env.ts`, `scripts/check-env.ts`,
  `.env.example`) are leftovers; `DATABASE_URL` and `DATABASE_OWNER_URL` are what is read. To be tidied with
  the per-runtime environment schema of Phase 1.
- The local cluster migrates as its superuser; a non-superuser owner role is still to be made.

## Starting point (recorded 2026-12-22, before any change)

| | |
|---|---|
| Branch, commit | `main`, `b6747e5` (same as `origin/main`) |
| Working tree | 46 changed paths before the migration began: 39 modified, 1 deleted, 6 new. They are finished earlier work (decisions D75, D76, D77) that the founder chose to leave uncommitted. They are not migration changes and must be kept: no reset, stash or clean. |
| Runtime | Node 24.18, pnpm 11.9, one lockfile, `pnpm-workspace.yaml` exists (build allow-list only, no packages yet) |
| Local tools | PostgreSQL 17 from Homebrew (`initdb`, `pg_ctl`, `psql`). **No Docker.** |
| Production | Vercel + Turso, running commit `b6747e5`. Untouched by this work until an owner-run cutover. |

Migration files so far:
- `docs/migration/STATUS.md`
- `tests/migration/legacy-fixture.ts`, `baseline.test.ts` and its snapshot (what the old database holds)
- `scripts/pg-local.sh`: the disposable local PostgreSQL (`pnpm db:pg:start | stop | reset | status`)
- `scripts/migration/gen-pg-schema.py` → `src/db/pg/schema.ts` (generated from `src/db/schema.ts`)
- `drizzle.pg.config.ts`, `drizzle/pg/0000_initial.sql` (35 tables, generated)
- `scripts/migration/gen-pg-rls.py` → `drizzle/pg/0001_roles_and_rls.sql` (role `radar_app`, policies on 24
  tenant tables, 25 same-workspace references)
- `src/db/pg/client.ts`: `openPool`, `migratePg` (owner only), `withWorkspace`
- `tests/pg/helpers.ts`, `tests/pg/tenant-isolation.test.ts` (`pnpm test:pg`)
- Changed existing files: `package.json` (commands, `pg`, `@types/pg`), `pnpm-lock.yaml`, `vitest.config.ts`
  (the default run leaves `tests/pg` out), `.gitignore` and `.vercelignore` (`data/pg`)

## Baseline before the migration (all run offline, on SQLite)

| Command | Result on 2026-12-22 |
|---|---|
| `pnpm typecheck` | clean |
| `pnpm test` | 361 passed, 0 failed, 54 files (in-memory SQLite, no network) |
| `pnpm test:e2e` | 12 passed (builds the app, serves on 127.0.0.1:3100, fresh `data/e2e.db`, in-memory mailbox) |
| `pnpm exec vitest run tests/migration` | 1 passed: the legacy fixture and its counts |
| `pnpm test:pg` | 8 passed, on PostgreSQL 17.11 at 127.0.0.1:54329, through the restricted role |

What `pnpm test:pg` proves today: the application role is neither owner nor superuser and cannot switch
row-level security off; a new row takes the workspace of its transaction; each workspace reads only its own
rows; without a workspace nothing is read or written; a pooled connection carries no workspace into its next
use; reading, changing, removing, forging and moving rows across workspaces is refused; a child row cannot
point at another workspace's parent, even for the owner; the do-not-contact list is per workspace (F1);
instants are `timestamptz` in the database and the same ISO strings in code.

There is no lint command. No test was failing before the migration.

Isolation of the existing commands, checked: `playwright.config.ts` blanks the hosted database, the AI, crawler
and search keys, the OAuth apps and the product's own sender, and sets `MAIL_PROVIDER=fake`; unit tests reset
the environment in `tests/helpers.ts`. Scripts in `scripts/` that reach paid services (`live-check`,
`live-profile-test`, `reanalyze`, `research-all`, `research-some`, `search-live`) have no confirmation step
and must not be run in this work.

## Findings in the current code (to be fixed by the migration, not before)

- **F1. The do-not-contact list is one list for the whole database.** `suppressions.value` is unique across
  workspaces, `addSuppression` never sets the workspace, and `listSuppressions` / `removeSuppression`
  (`src/lib/email/suppression.ts`) are not scoped. Any workspace reads and may remove every entry. It blocks
  correctly for everybody, so no recipient is harmed, but it shows one customer another's addresses. Production
  is on a waiting list, so nobody but the owner can see it today. Pinned in `tests/migration/baseline.test.ts`.
- **F2. `MAIL_PROVIDER=fake` is not an off switch.** With it set, real `mailboxes` rows stay usable
  (`resolveAll`, `src/lib/mail/index.ts`). The only global stop is `config.ephemeral`. The product's own
  sender (`ACCOUNT_SMTP_*`) ignores both.
- **F3. "Retry" of a failed send does not look in the Sent folder first** (`retryFailed`,
  `src/lib/outreach/send.ts`): an email that did go out can go out twice.
- **F4. A send that times out is marked failed without a lookup** (`markJobTimedOut`), while the abandoned
  attempt may still complete.
- **F5. The send window, the sending mode and the pause are not rechecked at the moment of sending**
  (`handleSendEmail`): a late job can send outside hours.
- **F6. Google sign-in matches by email only** and stores no Google subject id (`password_hash = "google"`):
  it opens an account created another way. Microsoft is tied to its subject id.
- **F7. Session ids are stored unhashed** (`sessions.id`).
- **F8. `/api/jobs/drain` is open outside production when `CRON_SECRET` is unset**, Vercel previews included.
- **F9. The test email and the account emails have no cap, no suppression check and no record.**

## Current to target

Status: **found** = exists and was read; **missing** = not in the code; **unverified** = not yet read closely.

| Area | Today (real paths) | Target | Action | Status |
|---|---|---|---|---|
| Layout | One Next.js app at the root, `src/` | Web at the root first, `apps/worker`, `packages/*` for db, domain, providers, jobs, config | Extract packages behind the existing `@/` alias; move the web app last or not at all | found |
| Database | SQLite through `@libsql/client`, `src/db/client.ts` (one connection, no multi-statement transactions, `db.batch`), 35 tables in `src/db/schema.ts` (909 lines, sqlite-core), 26 migrations in `drizzle/` | PostgreSQL 17 locally, Neon in production, `drizzle-orm/node-postgres`, pg-core schema, reviewed SQL migrations; old migrations kept under a legacy path | Rewrite the schema; change every query call (about 425 `.get()` / `.all()` / `.run()` in 50 files, 90 raw `sql` fragments, 9 `db.batch`) | found |
| Tenancy | `workspace_id` on most tables with a default of the first workspace; scoping by hand in queries (`src/lib/workspace.ts`, AsyncLocalStorage); child tables (facts, pages, drafts…) reach their workspace through `business_id` | `workspace_id` on every tenant row, composite foreign keys, row-level security, a non-owner runtime role, context set per transaction | Add the column where it is derived today; policies; a `withWorkspace(tx)` path for all tenant queries | found |
| Sign-in | Own code in `src/lib/auth/`: scrypt (`scrypt$salt$hash`), cookie `radar_session` signed with `AUTH_SECRET`, Google and Microsoft by hand, tokens for verification and reset stored as SHA-256 | Better Auth with the Drizzle adapter | Keep user ids; verify legacy scrypt and rehash on sign-in; store provider subject ids; no merge by email (F6) | found |
| Mailbox grants | `mailboxes` table, app password or Microsoft refresh token sealed by `src/lib/secret-box.ts` (AES-256-GCM, `v1.iv.tag.ct`, key from `MAILBOX_SECRET` or `AUTH_SECRET`); SMTP and IMAP only, Microsoft by XOAUTH2 | The same, kept; Graph and Gmail API adapters behind capability flags, disabled | Keep the sealed format and the key; add key versioning | found |
| Jobs | Table `jobs`, `src/lib/jobs/queue.ts`, `worker.ts` (six types), `scheduler.ts`, started by `src/instrumentation.ts` in dev; in production `tick.ts` through `/api/jobs/drain`, `kick.ts`, a GitHub workflow every 5 minutes and a Vercel daily cron | One Graphile Worker process, the same locally and in production | Typed versioned tasks; enqueue in the same transaction as the state change; remove the drain route, the workflow schedule and the startup hook behind a switch | found |
| Discovery | `src/lib/discovery/` (Serper Google Maps, Foursquare, web search, CSV), `dedupe.ts`, bundled GeoNames | Kept | Snapshot the search inputs and offer version on the search; fixtures for odd responses | found |
| Research | `src/lib/research/`, `handleInvestigateBusiness`; quotes checked word for word in `src/lib/ai/investigate.ts` (`validateInvestigation`); pages stored as text in `pages` | The same, plus immutable page versions with digest, and quote offsets | Add page version, digest and offsets; revalidation when a page changes | found; offsets missing |
| Qualification | `src/lib/scoring/qualify.ts`; verdict on `businesses.verdict` (qualified, needs_review, not_a_fit, insufficient_evidence, no_contact) | A tagged result where a fetch failure is its own state | Separate operational failure from "no opportunity" where they share a state | found, unverified in detail |
| Writing and checks | `src/lib/ai/outreach.ts`, `prompts.ts` (`outreach-15`), `src/lib/outreach/validate.ts`, independent check `CHECK_SYSTEM` | The same contracts, with the checker enumerating claims itself and spans per claim | Compare the writer's claims with the checker's; record versions and usage per check | found; span mapping missing |
| Sending | `src/lib/outreach/send.ts`, `handleSendEmail`, Message-ID at queue time, queued→sending in one statement, Sent-folder lookup on an unknown outcome, `autopilot.ts` | One decision function, a send intent bound to the exact draft version, states accepted / unknown / reconciled, no automatic resend | Build the decision function and the intent table; fix F3, F4, F5 | found; decision function and intent missing |
| Replies | `src/lib/mail/sync.ts`, `handleProcessReply`, classification, answers as drafts | The same, with cursors per folder and follow-ups paused before classification | Check the order of pause and classification; cursors | found, unverified in detail |
| Suppression | Global list (F1) | Per workspace, plus what must hold for everybody; public unsubscribe by token | Schema and scoping; unsubscribe route | found; unsubscribe link missing |
| Usage and cost | `workspace_usage`, `ai_usage`, `provider_usage`, plan limits in `src/lib/usage/` | Reserve before a paid step, settle after, one ledger | Add the reservation; race test | found; reservation missing |
| Storage | None: page text in the database | Private storage interface, local files, optional R2 | Interface and local adapter | missing |
| Billing | Plans in code, no payments | Local entitlements; Stripe adapter disabled | Interface and fake; no real products | missing |
| Observability | `console.log`, the System page | Structured redacted logs; Sentry and PostHog off by default | Logger with redaction tests | missing |
| Hosting | `vercel.json` (daily cron), `.github/workflows/run-jobs.yml` | Vercel web, Railway worker, CI workflow | Config files only; nothing is changed at a provider | found |
| Tests | Vitest on in-memory SQLite (361), Playwright (12) | Fast unit tests kept; database tests on a real local PostgreSQL | A disposable cluster for integration tests | found |

## Decisions taken so far

- **D-M1. No Docker on this computer.** The disposable database is a PostgreSQL 17 cluster made by `initdb`
  in a directory outside version control, bound to 127.0.0.1 on a port of its own. A `docker compose` file is
  added for machines that have Docker, but it is not what was tested here.
- **D-M2. The web app stays at the repository root** while packages are extracted beside it. Moving it risks
  the build tracing, the bundled place data and the test selectors for no gain during the transition.
- **D-M3. The legacy fixture is built by today's application code**, not written by hand, so it carries what
  a real database carries, defaults and quirks included.

- **D-M4. The existing queries move by a bridge, not by a rewrite in one go.** `getDb()` will answer from
  PostgreSQL through a thin layer that gives the query builders the `.get()`, `.all()` and `.run()` the code
  uses today, and runs each statement in a short transaction that names the workspace of the request (it is
  already known per request, `src/lib/workspace.ts`). That is the rule the SQLite code lives by anyway (one
  statement at a time, no multi-statement transactions), so the whole application can run on PostgreSQL
  early and stay usable; explicit `withWorkspace` blocks replace the bridge where several statements belong
  together. Code that works across workspaces on purpose (the scheduler, the product's own budget, the
  operator's usage page) gets named, narrow paths of its own.
- **D-M5. The PostgreSQL schema is generated from the SQLite one** while both exist, by fixed rules
  (`scripts/migration/gen-pg-schema.py`). When the old engine is removed, the generated file becomes the
  schema and the generator is deleted.
- **D-M6. A new row's workspace comes from the transaction** (`default radar_workspace()`), not from the
  code and not from a fixed default. An insert outside a workspace fails. This closes F1 and every mistake
  of its kind at the database.
- **D-M7. Instants are `timestamptz`** read and written as the ISO strings the code already uses, so no
  comparison or formatting in the application changes.

## Ordered plan

Each step ends with typecheck, the narrow tests and a look at the diff.

1. **Phase 1a.** Local PostgreSQL commands: **done**. Still open here: a per-runtime environment schema and
   a fail-closed local profile (fixes F2 for local work).
2. **Phase 2a.** **Done and proven** (`pnpm test:pg`): the schema for all 35 tables with `workspace_id` on
   the 24 tenant tables, the first two migrations, the restricted role, row-level security, same-workspace
   references, `withWorkspace`. Still open: a non-superuser owner role for migrations (the local cluster
   migrates as its superuser), separate authority for the worker queue and for sign-in tables, and indexes
   reviewed against real access patterns.
3. **Vertical slice.** One seller action (start a search) through an authenticated workspace, PostgreSQL, a
   real Graphile worker, the fake map source and the existing progress page.
4. **Phase 2b.** Move the remaining queries module by module, the old database behind a switch until parity.
5. ~~Phase 2c, the importer~~ Dropped: the founder starts fresh (see the top). Instead: a seed for the
   synthetic scenario, and a small loader for the exported do-not-contact list.
6. **Phase 3.** Better Auth, legacy password verification, provider subject ids.
7. **Phase 4.** All six job types on Graphile; cost reservation; removal of the drain path.
8. **Phases 5 to 7.** Page versions and offsets; claim spans; the sending decision, intents and
   reconciliation; inbox cursors; suppression per workspace and the unsubscribe link.
9. **Phase 8.** Storage, entitlements, logs, hosting files, CI.
10. **Phases 9 and 10.** The proof table of the brief, the synthetic two-workspace scenario, documents.

## Risks

| Risk | Why it matters | How it is held |
|---|---|---|
| Uncommitted earlier work under the migration | A mistake in a large change can lose finished work that exists nowhere else | Never reset, stash or clean; migration changes are listed here; the founder can commit at any time |
| Size | About 28,000 lines, 425 query calls, 35 tables: several long sessions | Module by module behind a switch; this file is the resume point |
| Two database engines during the move | A query that passes on one and fails on the other | The old path stays the default until the same tests pass on PostgreSQL |
| SQLite habits | Text timestamps, 0/1 booleans, JSON as text, `LIKE` without case, no real transactions | Listed per table when the schema is written; tests for each |
| Sealed mailbox credentials | A different key makes every mailbox unreadable | The format and the key are kept; rows that cannot be opened are quarantined, never re-created |
| Passwords | Better Auth's own hash differs from the scrypt format used today | Verify the old format, rehash on sign-in; otherwise the reset path |
| Production keeps running the old code | Data written there after a snapshot is missing from an import | The cutover is owner-run with a write freeze (CUTOVER.md, Phase 10) |
| Costs of the target | A permanent worker and an always-on database are not free | Nothing is provisioned in this work; costs are listed for the owner before any cutover |
| Legal rules for sending | The brief asks for rules per country and provider; none exist as data today | Unknown jurisdiction blocks automatic sending; review stays possible |
