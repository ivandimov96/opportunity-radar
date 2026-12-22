# Going live on the new foundations

For the founder. Nothing in this file has been done. Every step that costs money, touches a real service or
can reach a real person is yours to approve, one at a time; the steps say which.

**What is live today:** the Vercel deployment runs the code of commit `b6747e5`, on the Turso database, with
the old job runner. None of the work described in `STATUS.md` is deployed; it is committed on the local
branch `foundations-migration` only.

**What cannot be undone once done:** step 9 (customers' data starts to be written to the new database).
Before it, going back is "leave the old deployment as it is". After it, going back means moving that data.

## Decisions to take first

| # | Decision | Why it is yours |
|---|---|---|
| A | Push the branch `foundations-migration` and merge it into `main` | The work is committed locally on that branch and nowhere else. The repository is public: pushing publishes it. Merging into `main` does not deploy by itself (a deploy is a command of its own), but check that Vercel is not set to deploy on push before you merge. |
| B | A hosted PostgreSQL (the brief names Neon) and its plan | Recurring cost. A worker that is always on keeps the database awake: budget for an always-on database, not a free one that sleeps. |
| C | A host for the worker (the brief names Railway) and its plan | Recurring cost. Sending email over SMTP from Railway needs their Pro plan; on a lower plan the worker can research and write but not send. |
| D | Whether Vercel's plan allows commercial use of the web application | Their terms; their Hobby plan does not. |
| E | A paid test of the writer and the checker as they now stand (`outreach-15`, `check-4`, `research-8`) | About $0.50 for three businesses; nothing is sent. They have never run against a model. |
| F | Whether sending on its own is switched on at all (`AUTOMATIC_SENDING`), and from which kinds of mailbox | Off by default. Gmail and Microsoft mailboxes are excluded unless you widen it and answer for it. |
| G | Billing: a payment provider, prices, and whether your company can open an account with it | Nothing is assumed. Billing is off; plans are set by hand. |

## The steps

1. **Push and merge** (decision A). Then CI runs on GitHub for the first time: read its result before going on. It
   has not run there yet.
2. **Create the database** (decision B). In its console create four logins, one per role, after the first
   migration has created the roles (step 3): members of `radar_app`, `radar_auth`, `radar_worker`, and the
   owner. Note four addresses, each ending in `?sslmode=verify-full`. The worker's must be the direct
   address, not a pooled one.
3. **Migrate**, from your computer, with the owner's address and nothing else of production:
   `DATABASE_OWNER_URL=<owner address> pnpm db:migrate`. Approve this by name: it is the first write to a
   production database.
4. **Test a restore** of that (still empty) database with the host's own backup feature. A backup that was
   never restored is a hope.
5. **Settings for the web application** (Vercel, Production): `DATABASE_URL`, `AUTH_DATABASE_URL`,
   `AUTH_SECRET`, `MAILBOX_SECRET`, `APP_URL`, the provider keys, the sign-in apps. Remove `TURSO_*`,
   `CRON_SECRET`. Do NOT set `DATABASE_OWNER_URL` or `WORKER_DATABASE_URL` there. `pnpm env:check production`
   reads a file of them and says what is missing, by name.
6. **Settings for the worker** (decision C): `DATABASE_URL`, `WORKER_DATABASE_URL`, `AUTH_SECRET`,
   `MAILBOX_SECRET` (the same values as the web application's), the provider keys. Not `AUTH_DATABASE_URL`.
   Leave `AUTOMATIC_SENDING` unset.
7. **Start the worker.** It refuses to start and names the setting if one is missing. Its first lines say
   "Worker connected". Stop it once on purpose and watch it say "stopped": that is a clean stop.
8. **Deploy the web application to a preview first**, pointed at the new database. Sign up (you become the
   owner of the first workspace), connect a mailbox, run one search, research one business, write one email,
   send it to an address of your own. The System page shows the worker, the queue and the costs.
9. **Deploy to production.** From here the new database holds real data.
10. **Remove what the old setup needed**: the GitHub secrets `CRON_SECRET` and `APP_URL`, the Turso database
    (after you are sure nothing in it is needed: you said nothing is).
11. **Watch for a week**: the System page (queue age, failed jobs, costs to decide), the mailbox's own Sent
    folder against what the product says it sent, and the database's connection count.

## If something is wrong

| When | What to do |
|---|---|
| Before step 9 | Leave production as it is. Nothing of the old setup was changed. |
| After step 9, the web application misbehaves | Set `SENDING=off` on both processes first: nothing leaves while you look. Then redeploy the previous build of the new code. Do not point the old code at the new database or the new code at the old one. |
| An email's outcome is "unknown" | Look in the mailbox's Sent folder. Retry does that itself and sends only if the email is not there. |
| The worker is down | Nothing is lost: jobs wait. Emails planned for a time that has passed go out when it is back, inside the sending hours. |

## What the providers must have agreed to before real use

This is a list to check with each provider's current terms, not a statement that any of it is in order.

| Provider | Check | State |
|---|---|---|
| Anthropic | That reading business websites and writing first-contact emails is a permitted use; what is retained of prompts | Prepared locally. Not checked against the current policy by you. |
| Serper | That storing and showing map listings this way is within its terms and Google's | Prepared locally. Not checked. |
| Firecrawl | That reading the sites of businesses you may write to is within its terms; the monthly plan against `FIRECRAWL_MONTHLY_CREDIT_BUDGET` | Prepared locally. Not checked. |
| Google (sign-in) | The OAuth app is verified for the scopes it asks (basic profile only) | Used for sign-in only. No Gmail scope is asked for, and none should be for unasked email. |
| Microsoft (sign-in and mailbox) | The app registration's consent screen; that a customer's Microsoft 365 allows SMTP sign-in; that their use is not bulk sending | A personal Outlook mailbox was connected once on 2026-11-20. The consent flow has changed since (a proof key was added) and has not been tried again. |
| A customer's own mail server | That its provider allows the customer's use | The customer's to know; the product does not send on its own from Gmail or Microsoft mailboxes. |
| The law where a recipient is | Whether a business there may be written to unasked, and what the email must carry | The product records a short note for four countries and "a person decides" for the rest. It needs a lawyer's review per market before you rely on it. |
| Payment provider | That your company can open an account from its country of incorporation | Not started. Billing is off. |

Expected recurring costs (yours to price, none assumed here): the database, the worker's host, Vercel if a
paid plan is needed, the three providers by use, and a mail service for the product's own emails
(`ACCOUNT_SMTP_*`).
