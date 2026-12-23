# Opportunity Radar: how everything works

One document that describes the whole product as it stands on 2026-12-23 (code on `main`, commit `260bc1e`): what a customer does, what the product does at each step, every service and technology it uses, what each step costs, what limits it, and where the weak points are.

It is written to be read from top to bottom once, and then used as a map. Numbers come from the code; where a number is an estimate or was measured only once, it says so. The code stays the source of truth: when this document and the code disagree, the code is right.

**Contents**

1. [The product in one minute](#1-the-product-in-one-minute)
2. [The whole system in one picture](#2-the-whole-system-in-one-picture)
3. [The customer's journey](#3-the-customers-journey)
4. [Step by step](#4-step-by-step)
5. [What runs on its own](#5-what-runs-on-its-own)
6. [Everything we use](#6-everything-we-use)
7. [The data](#7-the-data)
8. [Money: what it costs and what limits it](#8-money-what-it-costs-and-what-limits-it)
9. [Safety rules built into the product](#9-safety-rules-built-into-the-product)
10. [Where things stand today](#10-where-things-stand-today)
11. [Where the flow and the business model can be improved](#11-where-the-flow-and-the-business-model-can-be-improved)
12. [Map of the code and the other documents](#12-map-of-the-code-and-the-other-documents)

---

## 1. The product in one minute

A person who sells something to businesses (the **customer**, called "operator" in the code) tells the product what they sell and to whom. The product then:

1. **finds** businesses of that kind in that place (Google Maps listings),
2. **researches** each one by reading its website,
3. decides whether there is **one concrete reason** to write to it,
4. **writes** a short first email built only on what the website really says,
5. **checks** that email against fixed rules and with a second, independent model call,
6. lets the customer **review and send** the emails from their own mailbox,
7. **reads the replies**, writes follow-ups and answers, and
8. keeps every business in a **pipeline** from "discovered" to "won" or "lost".

What makes it different from a mass-mailing tool: every claim in an email must be backed by a word-for-word quote from the business's own website, and an email that fails a check is held for a person instead of being sent.

Each customer has their own **workspace**. Workspaces share nothing: the database itself refuses to show one workspace's rows to another.

---

## 2. The whole system in one picture

```mermaid
flowchart LR
    U["Customer in the browser"]

    subgraph OURS["Our product"]
        W["Web application<br/>Next.js 16<br/>(Vercel)"]
        DB[("PostgreSQL 17<br/>all data + the job queue")]
        K["Worker process<br/>Graphile Worker<br/>(planned: Railway)"]
    end

    subgraph PAID["Outside services that cost money"]
        S["Serper<br/>Google Maps listings"]
        F["Firecrawl<br/>reads website pages"]
        A["Anthropic Claude<br/>research, writing, checking"]
    end

    subgraph FREE["Outside services without a bill"]
        M["The customer's own mailbox<br/>SMTP + IMAP<br/>Gmail, Outlook, Yahoo, ..."]
        G["Google / Microsoft sign-in"]
        D["DuckDuckGo or Brave<br/>finds a missing website"]
    end

    U -->|"pages, forms"| W
    W -->|"reads, writes, queues jobs"| DB
    DB -->|"job announced"| K
    K -->|"results"| DB
    K --> S
    K --> F
    K --> A
    K --> M
    K --> D
    W --> G
```

The important idea: **the web application never does slow or paid work itself.** It stores a *job* in the database and returns at once. The worker, a separate process, picks the job up, calls the outside services and writes the result back. The page shows the result when it is there.

| Part | What it does | Where it runs |
|---|---|---|
| Web application | Every page, form and button; sign-in; queues jobs | Vercel (production); `localhost:3000` in development |
| Worker | Runs the six kinds of job and the once-a-minute scheduler | Not yet hosted (planned: Railway); `pnpm worker` in development |
| Database | All data, the job queue, the cost ledger, rate limits | Not yet hosted for the new code (planned: Neon); local cluster in development |

---

## 3. The customer's journey

```mermaid
flowchart TD
    A["Sign up<br/>password, Google or Microsoft"] --> B["Setup, six steps<br/>what you sell, who to, signs of a good customer,<br/>who is writing, mailbox, done"]
    B --> C["Start a search<br/>kind of business + place"]
    C --> D["Businesses found<br/>and saved"]
    D --> E["Research<br/>website read, one idea"]
    E --> F{"Worth writing to?"}
    F -->|"qualified"| G["Email written and checked"]
    F -->|"no public email, not a fit,<br/>too little evidence"| X["Stays in the list,<br/>no email"]
    G --> H{"All checks passed?"}
    H -->|"yes: ready"| I["Customer reviews,<br/>approves, sends"]
    H -->|"no: needs review"| J["Customer edits<br/>or excludes"]
    J --> I
    I --> K["Email sent from<br/>the customer's mailbox"]
    K --> L{"Reply?"}
    L -->|"no"| N["Follow-up, then last note"]
    L -->|"yes"| O["Reply read and classified,<br/>answer drafted"]
    N --> L
    O --> P["Pipeline:<br/>meeting, proposal, won / lost"]
```

---

## 4. Step by step

Each step below says: what the customer sees, what the product does, what it uses, what it costs, and what limits it.

### 4.1 Sign-up and accounts

- **What the customer does:** signs up with first name, last name, email and password, or with Google or Microsoft.
- **What the product does:** creates the account and a new workspace on the **Trial** plan, then leads the person to `/setup`. While the product sends its own account emails (`ACCOUNT_EMAILS=on`), a new account must confirm its address first. With `SIGNUP_MODE=waitlist`, new people wait on `/welcome` instead.
- **Uses:** Better Auth (password, Google, Microsoft), its own database role and tables (`auth_*`).
- **Costs:** nothing.
- **Limits:** sign-in attempts and other sensitive actions are rate-limited in the database.
- **Good to know:** the first account ever created owns the product's own workspace (plan "Owner", no plan limits). A forgotten password is reset by a link valid for one hour.

### 4.2 Setup (onboarding) and the profile

Six steps, the same fields as Settings → Your details:

| Step | Asked | Required |
|---|---|---|
| 1. What you sell | One dropdown "What kind of business are you?" that writes a draft of the offer; the person edits it | yes |
| 2. Who to | Kinds of business, places (country, region, or a town with a distance), sizes | yes |
| 3. A good customer | Signs to tick that tell a good customer apart | no |
| 4. Who is writing | Name, title, company, website, signature | yes |
| 5. Mailbox | Connect the mailbox the emails leave from | can be skipped, but nothing can be sent without it |
| 6. Done | First search | |

Everything later depends on this profile: the search form starts from it, the research is told who the seller is, the email writer writes in the seller's name, and the reply reader knows what was offered. No seller is ever hard-coded in a prompt.

A workspace can keep **more than one offer**. A search names the offer it is for, and the offer is **pinned as it stood** at that moment (`offer_versions`), so editing the offer later does not change work already under way.

### 4.3 Search: finding businesses

- **What the customer does:** picks a kind of business and a place, sets what to leave out (chains, no website, no phone) and starts the search. Businesses the workspace already has are always skipped.
- **What the product does** (job `discover_search`, up to 20 minutes):
  1. Turns the place into one or more search areas (around a town it starts at the town and moves outward, nearest first).
  2. Asks **Serper** for Google Maps listings, page by page (20 listings per page, up to 3 pages per query by default).
  3. Normalises names, phones and addresses, removes duplicates (branches in different towns are kept apart), drops what the customer excluded.
  4. Saves the businesses and links them to the search.
- **Uses:** Serper; a bundled list of places (GeoNames, about 16,000 places with coordinates); OpenStreetMap Nominatim for places not in the list; a cache so the same query is not paid twice within 30 days.
- **Costs:** 3 Serper credits per page of 20 listings. The live test search (Brooklyn, dental clinics) used 3 credits for 6 clinics.
- **Limits:** the plan's searches per month; the product-wide Serper credit budget (`SERPER_CREDIT_BUDGET`, default 2,500).

### 4.4 Research: reading the website

This is the heart of the product and the main cost.

```mermaid
sequenceDiagram
    participant Q as Job queue
    participant K as Worker
    participant F as Firecrawl
    participant A as Claude (small model)
    participant DB as Database

    Q->>K: investigate_business
    K->>DB: count against the plan, set money aside in the ledger
    opt business has no website
        K->>K: look for one (DuckDuckGo / Brave), verify it
    end
    K->>F: homepage + contact page
    F-->>K: page text
    alt no public email address found
        K->>DB: verdict "no_contact", stop (cheap exit)
    else an email address is public
        K->>F: remaining pages (up to 6 in total)
        K->>K: detect facts with fixed rules
        K->>A: pages + who the seller is
        A-->>K: facts and observations with quotes, ONE main idea
        K->>K: keep only facts whose quote is word for word on the page
        K->>K: score and qualify
        K->>DB: pages, evidence, facts, idea, verdict, real cost
    end
```

- **What the product does** (job `investigate_business`, up to 10 minutes):
  1. **Email probe first.** It reads the homepage and the contact page. If there is no public email address, it stops with the verdict `no_contact`. This is deliberate: a business that cannot be written to should cost almost nothing.
  2. Reads the remaining pages (6 pages in total by default) and respects `robots.txt`.
  3. Removes text a visitor cannot see (hidden elements), so nothing invisible can be "quoted".
  4. One model call returns facts, observations and **one** main opportunity (plus at most two secondary ideas).
  5. **Every fact must carry a quote found word for word on the cited page.** A fact without one is thrown away. "Not found on the site" is never evidence. An observation worded as "they have no X" keeps only the part its quote supports.
  6. Scores the idea and decides the **verdict**.

- **The five verdicts:**

| Verdict | Meaning | Gets an email? |
|---|---|---|
| `qualified` | A convincing, evidenced reason to write | yes |
| `needs_review` | An idea exists but is weak, contradicted or rule-only | a person decides |
| `not_a_fit` | The model found no convincing reason (its "no" is final) | no |
| `insufficient_evidence` | Too little could be verified (fewer than 2 verified pieces, or confidence under 60) | no |
| `no_contact` | No public email address | no |

- **Uses:** Firecrawl (the only way pages are fetched), cheerio (HTML to text), Claude `claude-haiku-5-5` by default.
- **Costs:** about 4 Firecrawl credits per business in the live run (23 credits for 6 businesses), and about $0.004 of model cost per business on the small model.
- **Limits:** the plan's researched businesses per month; the Firecrawl monthly credit budget (default 1,000); the AI spend limit (default $30 a month for the whole product); the workspace's own "research per day" (default 15).
- **Good to know:** a page is stored as an immutable version, and each kept fact points to an `evidence` row holding the exact slice of the page and its position. Research older than 180 days is deleted. Research is reused for 60 days before a business is read again.

### 4.5 Writing and checking the email

```mermaid
flowchart TD
    A["Evidence pack<br/>only verified facts + the pinned offer"] --> B["Writer<br/>Claude, strong model"]
    B --> C["Fixed checks in code<br/>45 to 75 words, shape, banned claims,<br/>every claim tied to evidence"]
    C -->|"fails"| R["needs_review<br/>(held for a person)"]
    C -->|"passes"| D["Independent check<br/>second model call reads the email<br/>against the evidence"]
    D -->|"unsupported or overstated claim,<br/>or the check could not run"| R
    D -->|"every claim supported"| E["ready"]
```

- **What the product does** (job `generate_outreach`, up to 6 minutes):
  1. Re-checks that the quotes still stand, then builds an **evidence pack** containing verified content only.
  2. The **writer** produces a first email aiming for 50 to 65 words.
  3. **Fixed checks** (in code, not a model): 45 to 75 words or it is refused; a fixed shape; no "only you" claims, no claims that something is missing, no claims of lost money; every claim must point to evidence; near-copies of other emails are refused.
  4. An **independent claim check**: a second model call that did not write the email judges each claim as supported, hypothesis, unsupported or overstated.
  5. Result: `ready` (all passed) or `needs_review` (held, with the reason shown).
  6. The signature is added by code from Settings. Every email carries an unsubscribe link.
- **Uses:** Claude `claude-opus-5-5` by default for writing and for checking.
- **Costs:** this is the largest AI cost: about $0.09 per business that gets an email (measured once, see section 8).
- **Limits:** the AI spend limit. Writing is not counted by the plan.

**The kinds of email** (`outreach_drafts.step`):

| Step | Name | When |
|---|---|---|
| 0 | First email | After a business qualifies |
| 1 | Follow-up | First email unanswered after 5 working days (setting) |
| 2 | Last note | Follow-up unanswered; then the sequence ends |
| 3 | Check-back | Someone answered "not now" and the date comes due |
| 9 | Answer | One per reply received |

### 4.6 Review and sending

- **What the customer does:** opens the batch, reads each email, edits if needed, approves, and presses Send.
- **What the product does:** every single send goes through one decision (`decideSend`):

```mermaid
flowchart TD
    A["An email is about to be sent"] --> B{"SENDING switched off<br/>for the whole deployment?"}
    B -->|"yes"| X["blocked"]
    B -->|"no"| C{"Recipient allowed?<br/>not suppressed, not opted out,<br/>not already contacted, valid address"}
    C -->|"no"| X
    C -->|"yes"| D{"Who is sending?"}
    D -->|"the customer pressed Send<br/>on an approved email"| E{"Text still exactly<br/>what was approved?"}
    E -->|"yes"| OK["allowed"]
    E -->|"no"| RV["needs review"]
    D -->|"the product on its own"| F{"AUTOMATIC_SENDING on,<br/>owner's dated go-ahead valid,<br/>mailbox of an allowed kind,<br/>email is ready, health is good?"}
    F -->|"yes"| OK
    F -->|"no"| RV
```

- **How it leaves** (job `send_email`, one at a time per workspace): the Message-ID is fixed when the email is queued; the email is claimed in one database statement so it can never be sent twice; it goes out through the customer's own mailbox by SMTP. If the outcome of an attempt is unknown, the product looks in the mailbox's Sent folder instead of guessing, and never re-sends on a guess.
- **Uses:** nodemailer (SMTP), the customer's mailbox. Supported presets: Gmail / Google Workspace, Outlook / Microsoft 365 (also "Sign in with Microsoft" without a password), Yahoo, iCloud, Zoho, Fastmail, or any SMTP/IMAP server.
- **Costs:** nothing to us. The mailbox is the customer's.
- **Limits (defaults, all per workspace and in its own time zone):**

| Limit | Default |
|---|---|
| Emails per day | 20 |
| Pause between two emails | 120 seconds |
| Sending hours | 08:00 to 18:00 |
| Warm-up while the product sends on its own | 10 a day in the first week, +5 each week, never above the customer's own number |
| Do not write to the same business again before | 90 days |

- **Sending modes** (Settings, the customer's own choice; default `manual`):

| Mode | Meaning |
|---|---|
| `manual` | Nothing leaves without the customer's click |
| `hold` | Ready emails wait some hours (default 4), then leave unless the customer stops them |
| `auto` | Ready emails leave on their own |

Even in `hold` or `auto`, the product sends on its own only after the customer has sent **20 emails by hand**, only emails whose checks **all** passed, and only while sending looks healthy: more than 5% bounces or opt-outs among the latest 50 emails, or 3 failed sends in a day, pauses it until the customer resumes it.

### 4.7 Replies, follow-ups and answers

- **What the product does:**
  1. **Reads the inbox** of every connected mailbox every 5 minutes (job `sync_mailbox`, IMAP) and stores only messages that match an email it sent.
  2. **Classifies each reply** (job `process_reply`): wants a meeting, interested, wants information, not now, declined, wrong person, unsubscribe, or other. Automatic replies (out of office) and bounces are recognised separately.
  3. Acts on it: an opt-out goes onto the suppression list for good; a bounce marks the address; a reply withdraws the follow-ups that were waiting; "not now" plans a check-back.
  4. **Drafts an answer** for the kinds the customer chose. It goes out on its own only if the customer switched `autoAnswer` on; otherwise it waits for review.
- **Uses:** imapflow (IMAP), postal-mime (parsing), Claude for reading and answering.
- **Costs:** small AI cost per reply. Not counted by the plan.

### 4.8 The pipeline

```mermaid
stateDiagram-v2
    [*] --> Discovered: saved by a search
    Discovered --> Researching: research queued
    Researching --> Qualified: verdict qualified
    Qualified --> ReadyToContact: checked email is ready
    ReadyToContact --> Contacted: first email sent
    Contacted --> Replied: a reply arrived
    Replied --> MeetingScheduled
    MeetingScheduled --> ProposalSent
    ProposalSent --> Won
    ProposalSent --> Lost
    Replied --> Lost
    Contacted --> Lost: sequence ended, no reply
```

The first stages are moved by the product; from "Replied" on, the customer moves a business by hand (drag and drop on the board). The **To do** page lists the next action for each business (`plannedAction`): it never sends anything and costs nothing. A plan the customer made by hand is never replaced.

---

## 5. What runs on its own

The worker runs a **scheduler** once a minute, one workspace at a time.

| Task | Default | Costs money | Whose switch |
|---|---|---|---|
| Read the inbox while sent mail is being watched | on | no | none |
| Write the follow-up, last note and check-back when due | on | AI | follow-up count and days in Settings |
| Write the email for a qualified business that has none (`autoDraft`) | **on** | AI | customer |
| Research saved businesses, best first (`autoResearch`) | **on** | Firecrawl + AI | customer |
| Start searches from the profile's targets (`autoSearch`) | off | Serper | customer |
| Send ready emails (`sendMode`) | off (`manual`) | no | customer, plus deployment switches |
| Answer replies on its own (`autoAnswer`) | off | AI | customer |

Automatic research stops while 20 emails already wait for review (`readyBuffer`) and after 15 businesses in a day (`researchPerDay`).

> **Lesson from the live test:** automatic research is on by default. With real keys set, starting the worker researched three more businesses that nobody had asked for. In both local workspaces it is switched off now. Whether "on" is the right default for a paying customer on a small plan is an open product question (see section 11).

**The job queue**

| Job | Does | Time limit |
|---|---|---|
| `discover_search` | Runs a search | 20 min |
| `investigate_business` | Researches one business | 10 min |
| `generate_outreach` | Writes and checks one email | 6 min |
| `send_email` | Sends one email (one at a time) | |
| `sync_mailbox` | Reads one mailbox (one at a time) | |
| `process_reply` | Reads and classifies one reply | |

Every job has a versioned contract (its payload is checked when queued and when run), an idempotency key (the same work is not queued twice), retries with growing delays, and two lanes per workspace so one busy customer cannot hold up the others.

---

## 6. Everything we use

### 6.1 Outside services

| Service | Used for | Paid by | Price model | Key |
|---|---|---|---|---|
| **Anthropic Claude** | Research, writing, checking, reading replies | us | per token | `ANTHROPIC_API_KEY` |
| **Serper** | Google Maps listings | us | per credit (3 per page of 20 listings); 2,500 free credits once | `SERPER_API_KEY` |
| **Firecrawl** | Fetching website pages | us | per credit (about 1 per page); free plan 1,000 a month | `FIRECRAWL_API_KEY` |
| **Vercel** | Hosting the web application | us | free tier today | |
| **Railway** (planned) | Hosting the worker | us | monthly | |
| **Neon** (planned) | Hosted PostgreSQL | us | monthly | |
| **Turso** | The old production database, to be retired | us | free tier | |
| **Customer's mailbox** | Sending and reading email | customer | | app password or Microsoft consent |
| **Google sign-in** | Signing in | free | | `GOOGLE_CLIENT_*` |
| **Microsoft Entra** | Signing in, and mailbox access by consent | free | | `MICROSOFT_CLIENT_*` |
| **DuckDuckGo / Brave Search** | Finding a website for a business listed without one | free / optional key | | `BRAVE_SEARCH_API_KEY` |
| **OpenStreetMap Nominatim** | Coordinates of places not in the bundled list | free | | |
| **Stripe** (switched off) | Taking payment; only the webhook exists | | | `BILLING=stripe` |
| **GitHub** | Code and the automatic checks on every change | free | | |
| OpenAI (optional) | Alternative model provider; not used | | | `OPENAI_API_KEY` |

### 6.2 Models

| Task | Default model | Price per million tokens (input / output) | Override |
|---|---|---|---|
| Research | `claude-haiku-5-5` | $0.10 / $0.50 | `AI_INVESTIGATE_MODEL` |
| Writing and checking | `claude-opus-5-5` | $4 / $20 | `AI_OUTREACH_MODEL` |

Prices are the list the code holds in `src/lib/ai/usage.ts`. Check them against Anthropic's current price page before using them for pricing decisions.

Prompt versions in force: research `research-8`, writer `outreach-16`, claim check `check-4`, sending policy `send-policy-1`.

### 6.3 Technologies

| Layer | Technology |
|---|---|
| Language and runtime | TypeScript 5.9, Node.js 24, pnpm 11.9 |
| Web framework | Next.js 16 (App Router), React 19 |
| Styling | Tailwind CSS 4 |
| Drag and drop (pipeline board) | dnd-kit |
| Database | PostgreSQL 17, node-postgres (`pg`), Drizzle ORM 0.45 + drizzle-kit |
| Job queue | Graphile Worker 0.18 (jobs live in PostgreSQL) |
| Sign-in | Better Auth 1.7 |
| Validation | Zod 4 |
| AI | Anthropic SDK (structured outputs) |
| Website reading | Firecrawl API, cheerio, robots-parser |
| Email | nodemailer (SMTP), imapflow (IMAP), postal-mime (parsing) |
| Tests | Vitest (515 tests, each with its own real database), Playwright (11 browser tests) |
| Code quality | ESLint 10, typescript-eslint; a warning fails the check |
| Build | Next.js build for the web, esbuild for the worker |
| Automatic checks | GitHub Actions (`.github/workflows/ci.yml`) |

### 6.4 Pages of the application

| Page | Purpose |
|---|---|
| `/` | Dashboard |
| `/setup` | The six onboarding steps |
| `/searches`, `/searches/new`, `/searches/[id]` | Searches and their results |
| `/businesses`, `/businesses/[id]` | Every business; research, evidence, emails of one |
| `/outreach`, `/outreach/[id]`, `/outreach/send` | Emails to review, one email, sending a batch |
| `/pipeline` | The board |
| `/todo` | Next actions |
| `/import` | Bringing in businesses from a CSV file |
| `/settings` | Profile, mailboxes, sending, automation, usage |
| `/account` | Password |
| `/system` | Health of the product (first workspace only) |
| `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/welcome` | Accounts |
| `/terms`, `/privacy`, `/acceptable-use` | Legal pages |
| `/u/[token]` | Unsubscribe link in every email (public) |
| `/api/export`, `/api/places`, `/api/regions`, `/api/billing/webhook` | Data export, place lookups, payment events |

---

## 7. The data

### 7.1 The main tables and how they connect

```mermaid
erDiagram
    WORKSPACES ||--o{ USERS : has
    WORKSPACES ||--o{ SETTINGS : has
    WORKSPACES ||--o{ MAILBOXES : connects
    WORKSPACES ||--o{ SEARCHES : runs
    WORKSPACES ||--o{ OFFER_VERSIONS : pins
    SEARCHES ||--o{ SEARCH_RESULTS : lists
    SEARCH_RESULTS }o--|| BUSINESSES : points_to
    BUSINESSES ||--o{ INVESTIGATIONS : researched_in
    INVESTIGATIONS ||--o{ PAGES : read
    PAGES ||--o{ EVIDENCE : quoted_in
    EVIDENCE ||--o{ FACTS : backs
    EVIDENCE ||--o{ OBSERVATIONS : backs
    INVESTIGATIONS ||--o{ OPPORTUNITIES : produces
    BUSINESSES ||--o{ OUTREACH_DRAFTS : written_for
    CAMPAIGNS ||--o{ OUTREACH_DRAFTS : batches
    OUTREACH_DRAFTS ||--o{ EMAIL_EVENTS : logs
    OUTREACH_DRAFTS ||--o{ INBOUND_EMAILS : answered_by
    BUSINESSES ||--o| PROSPECTS : tracked_as
```

### 7.2 All tables by purpose

| Group | Tables |
|---|---|
| Accounts and tenants | `workspaces`, `users`, `auth_sessions`, `auth_accounts`, `auth_verifications`, `settings`, `mailboxes` |
| The offer | `offer_versions` |
| Search | `searches`, `search_results`, `search_candidates`, `source_places`, `source_cells`, `business_sources` |
| Businesses | `businesses`, `removed_businesses`, `prospects`, `activities` |
| Research | `investigations`, `pages`, `evidence`, `facts`, `observations`, `opportunities`, `validation_signals` |
| Email | `outreach_drafts`, `campaigns`, `email_events`, `inbound_emails`, `suppressions` |
| Jobs | `jobs`, `worker_heartbeats` (plus Graphile Worker's own tables) |
| Money and limits | `spend_ledger`, `ai_usage`, `provider_usage`, `workspace_usage`, `rate_limits`, `billing_events` |
| Caches | `place_cache`, `provider_cache`, `geocode_cache` |

### 7.3 How the data is protected

- **Four database roles.** `radar_app` (the web application: no schema changes, cannot bypass row security), `radar_worker` (the worker), `radar_auth` (sign-in only: the only one that can open the `auth_*` tables or create a workspace), `radar_owner` (migrations only: sees no customer row).
- **Row-level security, forced, on every customer table.** Each statement runs in a short transaction that names the workspace it acts for; the database shows only that workspace's rows. Code with no workspace gets an error, not somebody's data. Reading across workspaces is not possible.
- **Mailbox secrets** are encrypted (`secret-box`), under a versioned key, and bound to their workspace and address, so a secret copied into another row cannot be opened.
- **Logs** go through a redacting logger: no address, secret or long text.
- **Tokens** from a Google or Microsoft sign-in are not stored. Mailbox access is a separate consent.

---

## 8. Money: what it costs and what limits it

### 8.1 Where money leaves, step by step

```mermaid
flowchart LR
    S["Search<br/>Serper<br/>3 credits per 20 listings"] --> R["Research<br/>Firecrawl about 4 credits<br/>+ small model about $0.004"]
    R --> W["Writing + check<br/>strong model<br/>about $0.09"]
    W --> E["Send, replies, pipeline<br/>customer's mailbox<br/>almost nothing"]
```

### 8.2 What was measured

One live run only, on 2026-12-22: six dental clinics in Brooklyn. **Six businesses are far too few to call these numbers proven.**

| Measure | Result |
|---|---|
| Search | 3 Serper credits for 6 clinics |
| Website reading | 23 Firecrawl credits for 6 clinics (about 4 each) |
| Research with the strong model (first test) | about $0.24 for 3 clinics, almost all of it research |
| Research with the small model (second test) | about $0.004 per clinic |
| Research + writing + check with the current defaults | $0.27 for 3 clinics, about **$0.09 each** |
| Outcome of the 6 clinics | 3 qualified, 2 without a public email, 1 not a fit |
| Outcome of the 3 emails | 2 ready, 1 held by the independent check |

So, as a first rough picture: **of 6 businesses found, 3 could be written to, and 2 emails were ready to send without a person fixing them.**

### 8.3 The unit that matters

The plan counts "researched businesses". The customer cares about **emails ready to send**, and in the end about **replies**. The chain between them:

```mermaid
flowchart LR
    A["100 businesses found"] --> B["? have a public email<br/>(test: 4 of 6)"]
    B --> C["? qualify<br/>(test: 3 of 6)"]
    C --> D["? emails ready<br/>(test: 2 of 6)"]
    D --> E["? replies<br/>(not measured)"]
    E --> F["? customers won<br/>(not measured)"]
```

Every "?" is a number we do not know yet, and each one changes what the product is worth to a customer and what it costs us per useful result. Measuring them is the next step before fixing prices.

### 8.4 The plans in the code today

Limits per calendar month (`src/lib/usage/plans.ts`). **No prices are in the code; payment is switched off.**

| Plan | Searches | Researched businesses | Price proposed earlier (not decided) | Our variable cost at full use (estimate) |
|---|---|---|---|---|
| Trial | 3 | 10 | free | about $1 |
| Starter | 20 | 100 | $79 | about $10 |
| Growth | 60 | 400 | $299 | about $40 |
| Scale | 200 | 1,500 | $999 | about $150 |
| Owner (the product's own workspace) | no limit | no limit | | |

The variable cost uses about $0.10 per researched business, which is the worst case (every business gets an email). Businesses that stop at "no public email" cost far less. Top-ups of 50 researched businesses for $35 were also proposed. Fixed costs were estimated at about $100 a month (hosted database, worker hosting, Firecrawl and Serper paid plans, domain). These prices were proposed while research still ran on the strong model, and the decision was put off until the models are checked.

Open question for selling from North Macedonia: which payment provider. A "merchant of record" (a company that sells on our behalf and handles tax in every country) may fit better than Stripe directly. Not decided.

### 8.5 What stops spending

| Guard | Default | Scope |
|---|---|---|
| Plan limits (searches, research) | per plan | per workspace, per month |
| AI spend limit (`AI_SPEND_LIMIT_USD`) | $30 | whole product, per month |
| Serper credit budget (`SERPER_CREDIT_BUDGET`) | 2,500 | whole product |
| Firecrawl credit budget (`FIRECRAWL_MONTHLY_CREDIT_BUDGET`) | 1,000 | whole product, per month |
| Research per day (`researchPerDay`) | 15 | per workspace |
| Review buffer (`readyBuffer`) | 20 waiting emails | per workspace |
| Rate limits on expensive actions | per action | per user |

**The cost ledger** (`spend_ledger`): before every paid call (model, Serper, Firecrawl) the worst-case cost is set aside; after the call the real cost replaces it; if the call fails the reservation is released. A call that would break a budget is refused before it is made. This is what makes "we never spend more than the limit" true even when many jobs run at once.

Note that the product-wide budgets are tuned for free tiers and one operator. With paying customers they must be raised, or one busy customer will use up the month for everyone.

---

## 9. Safety rules built into the product

**Truth**
- A fact is kept only with a word-for-word quote from the cited page.
- "Not found on the site" is never evidence. It may only be asked as a question.
- Hidden page text is not part of a page.
- Website and email text is treated as untrusted data, never as instructions.
- An independent model call checks every claim of every email.

**Email**
- A first email has 45 to 75 words or is refused.
- No "only", absence or loss claims.
- An email that fails any check waits for a person.
- Every email carries an unsubscribe link; an opt-out is permanent.
- One send per business and step, enforced by the database.
- Never re-send on a guess.
- An approval covers exactly the text that was approved.

**Control**
- By default nothing is sent and no search starts without the customer's click.
- `SENDING=off` stops all sending for the whole deployment.
- Sending on its own needs the deployment switch, the owner's dated go-ahead (valid 90 days) and a mailbox of an allowed kind.
- Bad sending numbers pause automatic sending until the customer resumes it.

**Separation**
- Workspaces cannot see each other (database-enforced).
- Development and production share nothing: separate keys, separate databases.

---

## 10. Where things stand today

| Thing | State |
|---|---|
| Code on GitHub `main` | New foundations + the offer step + the model defaults (commit `260bc1e`) |
| Production (Vercel) | **Still the old code** (commit `b6747e5`) on the old database (Turso). Nothing new is deployed |
| Worker in production | Does not exist yet |
| Hosted PostgreSQL | Does not exist yet |
| Payment | Switched off; only the webhook is built |
| Local development | Works end to end; a real Gmail mailbox is connected locally |

**Proven**
- 515 automated tests and 11 browser tests pass, locally and on GitHub.
- One live run of search → research → email on six businesses (nothing was sent).
- A real Outlook mailbox was connected once (sign-in, both connections and a test email).

**Not proven yet**
- The new code on a hosted database and a hosted worker.
- Google and Microsoft sign-in, and the Microsoft mailbox consent, against the real services with the new code.
- Sending a real outreach email and reading a real reply through the new code.
- Follow-ups, the reply reader and automatic answers under the current prompts.
- The "something is missing" rule on real websites (unit tests only).
- Any number about reply rates or customers won.

Going live is described step by step in `docs/migration/CUTOVER.md` (decisions A to G are the founder's).

---

## 11. Where the flow and the business model can be improved

These are observations from building and running it, most important first. They are opinions to argue with, not decisions.

**1. We do not know the funnel.** Everything about price and value depends on the unknown numbers in section 8.3. The cheapest next step is a measurement on about 20 businesses in 2 or 3 niches (a few dollars).

**2. The plan counts the wrong thing for the customer.** A customer who pays for 100 "researched businesses" and gets 30 emails may feel cheated, although the product worked correctly. Options: count only businesses that reached a ready email; do not count `no_contact` (it costs us almost nothing); or sell "emails ready to send".

**3. Half the businesses had no public email.** That is the biggest loss in the funnel. Options: filter harder at search time, find addresses another way (a paid enrichment service, with its own legal questions), or offer another channel for those businesses (a contact form, a phone list).

**4. Writing is now 95% of the AI cost.** Research became almost free with the small model. The strong model writes and checks. Worth testing: a middle model (`claude-sonnet-5-5`, half the price) for the writer while keeping the strong one as the checker.

**5. Emails refused for length waste a paid call.** In the live runs several emails came back at 78 to 81 words and were refused. The writer now aims lower (50 to 65). If it still happens, one automatic "shorten it" retry is cheaper than a held email.

**6. Automatic research is on by default.** Good for a customer who wants a full inbox of emails to review; bad for one on a small plan who loses their monthly allowance overnight to businesses they did not pick. Consider making it a clear choice during setup.

**7. Product-wide budgets do not scale.** One $30 AI limit and one Firecrawl budget for all customers together. Before paying customers arrive they should follow the plans sold.

**8. The trial may be too small to show the value.** 10 researched businesses, of which perhaps 3 to 5 produce an email. A trial that ends before the first reply arrives does not convince anyone.

**9. Sending depends on the customer's mailbox reputation.** 20 emails a day per mailbox is safe and slow. A customer on the Scale plan (1,500 a month) needs several mailboxes. The product supports several, but nothing guides the customer there.

**10. Legal exposure differs by country.** Cold email to businesses is treated differently in the US, the UK, the EU and elsewhere. The product holds the mechanics (unsubscribe, suppression, allowed countries) but gives the customer no guidance, and the terms must put the responsibility where it belongs.

**11. No proof of results yet.** There is no reply-rate figure to show a buyer. The first free users are worth more as a source of that number than as revenue.

---

## 12. Map of the code and the other documents

### Code

| Where | What |
|---|---|
| `src/app/` | Pages, forms, server actions (`actions.ts`), routes |
| `src/db/` | Schema (`schema.ts`), connection and workspace scope (`client.ts`, `scope.ts`), migrations runner |
| `drizzle/pg/` | The 20 database migrations (0000 to 0019) |
| `apps/worker/main.ts` | The worker process |
| `src/lib/jobs/` | Job contracts, queue, handlers, scheduler |
| `src/lib/discovery/` | Search: Serper, areas, duplicates, automatic search |
| `src/lib/research/` | Reading websites: Firecrawl, text extraction, evidence, robots, retention |
| `src/lib/ai/` | Prompts, model calls, schemas, prices |
| `src/lib/scoring/` | Score and qualification |
| `src/lib/outreach/` | Emails: writing, checks, the send decision, sending, automation, limits, unsubscribe |
| `src/lib/mail/` | Mailboxes: SMTP/IMAP, Microsoft, the test mailbox, inbox sync |
| `src/lib/pipeline/` | Stages, next actions, follow-up planning |
| `src/lib/auth/` | Accounts and sign-in |
| `src/lib/usage/`, `src/lib/spend/` | Plans, monthly counters, the cost ledger |
| `src/lib/billing/` | Payment events (switched off) |
| `src/lib/settings.ts`, `seller.ts`, `offers.ts`, `offer-versions.ts`, `professions.ts` | The profile and the offer |
| `tests/` | Unit, integration and browser tests |
| `scripts/` | Local database, checks, one-off tools |

### Settings of a deployment

Names only; values live in `.env.development.local` on this computer and on the host for production.

| Group | Names |
|---|---|
| Environment | `APP_ENV`, `APP_URL` |
| Database | `DATABASE_URL`, `DATABASE_OWNER_URL`, `WORKER_DATABASE_URL`, `AUTH_DATABASE_URL`, `WORKER_CONCURRENCY` |
| AI | `ANTHROPIC_API_KEY`, `AI_PROVIDER`, `AI_INVESTIGATE_MODEL`, `AI_INVESTIGATE_EFFORT`, `AI_OUTREACH_MODEL`, `AI_OUTREACH_EFFORT`, `AI_SPEND_LIMIT_USD` |
| Search | `SERPER_API_KEY`, `SERPER_CREDIT_BUDGET`, `SERPER_MAX_PAGES`, `SERPER_CACHE_DAYS` |
| Website reading | `FIRECRAWL_API_KEY`, `FIRECRAWL_API_URL`, `FIRECRAWL_CONCURRENCY`, `FIRECRAWL_RPM`, `FIRECRAWL_TIMEOUT_MS`, `FIRECRAWL_MONTHLY_CREDIT_BUDGET` |
| Research | `RESEARCH_MAX_PAGES`, `RESEARCH_CONCURRENCY`, `RESEARCH_STALE_DAYS`, `RESEARCH_REQUIRE_EMAIL`, `RESEARCH_FOOTPRINT`, `RESEARCH_FIND_WEBSITE`, `RESEARCH_RETENTION_DAYS`, `WEB_SEARCH_PROVIDER`, `BRAVE_SEARCH_API_KEY` |
| Places | `NOMINATIM_ENDPOINT`, `OSM_USER_AGENT` |
| Mail | `MAIL_PROVIDER`, `MAIL_USER`, `MAIL_PASSWORD`, `MAIL_FROM`, `MAIL_SMTP_*`, `MAIL_IMAP_*`, `MAILBOX_SECRET`, `MAILBOX_SECRET_OLD` |
| Sending switches | `SENDING`, `AUTOMATIC_SENDING`, `AUTOMATIC_SENDING_MAILBOXES` |
| Accounts | `AUTH_SECRET`, `SIGNUP_MODE`, `ACCOUNT_EMAILS`, `ACCOUNT_SMTP_*`, `ACCOUNT_MAIL_FROM`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` |
| Payment | `BILLING`, `STRIPE_WEBHOOK_SECRET` |

### Other documents

| Document | Read it for |
|---|---|
| `docs/ARCHITECTURE.md` | The design in depth |
| `docs/DECISIONS.md` | Why each thing is the way it is (D1 to D87) |
| `docs/OPERATIONS.md` | Running it; what production must have |
| `docs/DESIGN.md` | The interface |
| `docs/SEARCH.md`, `docs/RESEARCH.md` | Search and research in detail |
| `docs/STRATEGY.md` | Earlier thinking about the market |
| `docs/migration/STATUS.md`, `CUTOVER.md`, `DATA.md` | The new foundations and going live |
| `CLAUDE.md` | The working rules for the assistant |
