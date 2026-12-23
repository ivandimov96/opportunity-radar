# The idea-first flow: what was built, what was found, what is open

The record of the redesign asked for in `docs/Opportunity-Radar-Redesign-Claude-Code.md` ("the brief"). It is the resume point for this work: the checklist in section 6 says what is done, and section 7 says what is not.

Everything here was done on this computer, on the branch `redesign`. Nothing was committed, pushed or deployed; no paid service was called; no email was sent; no shared database was touched. The new flow is **off** for every workspace unless it is switched on by the product (section 5).

## 1. The idea in one paragraph

A seller should be able to open a result and decide "would I put my name on this idea?" in under a minute. So research no longer ends in an email. It ends in a short list of specific things the seller could do for one business, each with what the business itself says (quotes), a small example of the work, and what is not known. The seller chooses or rejects an idea **before** an email is paid for. A run that produces no idea is a correct run.

```mermaid
flowchart TD
  A["Confirm the offer and who it is for"] --> B["Preview the ceilings, confirm a sample of up to 5"]
  B --> C{"What did the pages show?"}
  C -->|"They already have it"| D["Passed, with both quotes shown"]
  C -->|"Too little, or no email"| E["Saved: watch, or resolve the contact"]
  C -->|"Two of their own sentences carry an idea"| F["Quotes, a small example, what is not known"]
  F --> G{"Would I offer this?"}
  G -->|"No"| H["Pass with a reason (can be undone)"]
  G -->|"Yes"| I["Ask for the email: written once, then checked"]
  I --> J{"Everything it says supported?"}
  J -->|"No"| K["Held with the reason; edit, then Check changes"]
  K --> J
  J -->|"Yes"| L["Approve. Sending stays a separate click"]
```

## 2. The baseline: what the code did before (and still does in the classic flow)

Read from the code on `main` at `260bc1e`, with the place each thing lives.

| Question of the brief | What the code does | Where |
|---|---|---|
| What starts paid work with nobody clicking? | A finished search queues research for **every** result it may (`autoInvestigateLimit` is empty by default). Research that ends "qualified" queues the email (`maybeAutoDraft`, on by default). The scheduler researches saved businesses (`autoResearch`, **on** by default, 15 a day), writes follow-ups, last notes and check-backs when they come due, and writes emails for qualified businesses. | `src/lib/jobs/handlers.ts`, `src/lib/jobs/scheduler.ts`, `src/lib/settings.ts` |
| What can a worker restart spend? | With default settings: research on every saved business with a website (up to 15 a day), then an email for each that qualifies, then follow-ups. This happened on 2026-12-22 (three clinics, about $0.57 nobody had approved). | same |
| Can one business be judged for two offers? | No. Research deletes every idea of the business and writes the new ones; the verdict is one column on the business. | `handleInvestigateBusiness`, step 8 |
| Does "one email per business and step" collide with several answers? | No: answers (step 9) are unique per reply, by their own index. | `outreach_one_answer_per_reply_idx` |
| Is "no email" mixed up with "bad fit"? | Stored apart (`no_contact`), with the reason. The wording was "research paused"; lists and the pipeline showed it beside the other negative outcomes. | `handlers.ts`, step 2b |
| Can an edit bypass the check? | Yes. An edit re-runs the fixed rules only; the independent check is dropped and an **approved email stays approved** when the fixed rules pass. A person could also approve through a failed check ("Approve anyway"). | `src/lib/outreach/drafts.ts` |
| Is something missing turned into a leading question? | Yes, by instruction: "If such a point matters, ask it as an open question (how do you handle ... today?)". The research also had a kind of idea, `new_for_customers`, defined as something "the pages do not show". | `src/lib/ai/prompts.ts` |
| Does the writer retry on its own? | Yes: a second paid attempt when a check fails (`MAX_WRITE_ATTEMPTS = 2`), including for length alone (45 to 75 words was a hard rule). | `src/lib/ai/outreach.ts`, `src/lib/outreach/validate.ts` |
| What is in an approval? | Recipient, subject, body, step, offer version, evidence ids. **Not** the mailbox, the signature or the footer. | `contentDigest`, `src/lib/outreach/decision.ts` |

None of this was changed for the classic flow: every existing test still describes it.

**Not done from section 2 of the brief:** screenshots of the old screens, and a set of 10 to 20 paired old/new outputs. The only real outputs on record are the six clinics of 2026-12-22 in the local database, which holds real businesses; they were not exported.

## 3. What was built

### The switch

`settings.flow` is `"classic"` (default) or `"ideas"`. It is read on the server every time (`src/lib/flow.ts`). No form can set it (`saveSettings` ignores it); only `setFlow()` does, which a script, the demo seed or a test calls. Switching back to `"classic"` is always possible.

### Nothing paid without a confirmed scope

| Path | In the idea-first flow |
|---|---|
| A search finishes | Researches only under a confirmed **run**, and never more than its places. No run: the results are listed and left alone. |
| Any other request for research (CSV import, a list action, "research again", adding an email, an older page) | Refused with a sentence ("needs a confirmed scope"), nothing queued. One business can be researched under a run of one, from its own screen, with the ceiling shown. |
| Research ends | Never queues an email. |
| The scheduler | Reads the inbox and plans next actions (both free), and stops there. No research, no writing, no follow-up, no search and no sending on its own, whatever the older settings say. |
| Writing | Only through `writeForIdea`: for an idea a person chose. A job queued any other way writes nothing. |
| A worker restart | Spends nothing. Tested: `tests/integration/idea-flow.test.ts`, "without a confirmed run nothing paid starts". |

A **run** (`run_authorizations`, `src/lib/ideas/runs.ts`) records who confirmed it, for which search and offer version, how many businesses, the ceilings that were shown, and when it lapses (24 hours). A place is taken in one statement that cannot take a place that is not there; the database also refuses it (`CHECK reserved <= max_research`). Stopping a run stops what has not started; the job looks at the run again before it reads a page.

### Research ends in ideas

One model call, as before, on the small model: facts and observations with verbatim quotes (the same check as always), and up to three candidate ideas in a new contract (`src/lib/ideas/schema.ts`, prompt `ideas-1`). Then the **rules decide, in code** (`src/lib/ideas/policy.ts`, version `idea-policy-1`):

| Rule | How it is checked |
|---|---|
| Evidence | Counted from the quotes: two that are not the same sentence. One is "watch". |
| Fit | The idea must name the seller's capability by quoting the seller's own words (four words or more, found in the offer). |
| Specificity | The example must be built from words that are in the business's own quotes. |
| Usefulness | The model's view, capped by what is there: two lines of example and a next step. |
| Timing | A date counts only when a quote states it and it is ahead. A passed date is **not** turned into "any time": the idea goes. |
| Invented need or urgency | Refused when the idea says something is missing, lost or urgent and no quote does. |
| Already offered | A quote that shows they have it defeats the idea: passed, with both quotes shown. |
| Arithmetic | A percentage of an amount is recomputed in cents. |
| One idea said twice | Kept once. At most one runner-up, and only when it is a different idea. |
| The older floors | Still apply: enough verified about the business, and a confidence of 60. |

The result is stored beside the existing rows (`opportunities.idea`, `investigations.assessment`), so everything that read the older columns still does. The **assessment** answers six questions separately: fit, evidence, contact route, verification, permission, recommendation. No address is "fit unknown", never "bad fit"; a published address is never "permission".

### One email, for a chosen idea

`src/lib/ideas/writer.ts` (writer `idea-email-1`, reader `idea-check-1`):

- The writer gets the chosen idea, the quotes it rests on, and the seller's words. Nothing else of the research.
- It may **abstain**. Then no email exists, and the reason is shown.
- One attempt. A second version is the seller's to ask for ("Rewrite").
- Length is advice: 29, 45, 75, 79 and 95 words all pass (`tests/unit/idea-email.test.ts`). What an email says is not advice: the fixed rules and the independent reader still hold it.
- New fixed rules: nothing "attached", no stock opening, no meeting request, no false familiarity.
- **An edit takes readiness away at once**, and the approval with it. "Check changes" checks the exact text that was frozen; a result for older text never lands on newer text.
- **A person cannot approve through a factual block.** There is no "Approve anyway" in this flow.
- Approving never queues a send.

### The screens

| Place | Address | What it is |
|---|---|---|
| Today | `/` | Replies first, then what is due, then ideas to review, then emails waiting for a decision. One action per row. |
| Find | `/find` | The offer as one editable brief; a preview worked out locally (ceilings per provider, what is left of the plan); "Research up to 5 businesses"; recent runs with a Stop button. A place name that could be several places is asked about. |
| Example | `/find/example` | Three made-up businesses on the real review screen. Costs nothing, stores nothing. |
| Review | `/ideas` | The businesses of a run, and the review pane: quotes with page and date, the example, the offer it rests on, "What we don't know", contact and permission as separate chips, Use / Try another / Watch / Pass with one-tap reasons and Undo. |
| Email | `/outreach/[id]` | As before, plus "Check changes" and three named ways to change an email (Edit, Rewrite, Different idea), each with its cost. |

Every older address still works. Below 1024 px the list and the pane are one column each, with a Back link that keeps the selection in the address.

## 4. What changed from the brief, and why

| The brief | What was done | Why |
|---|---|---|
| Replace the six setup steps with one brief | The brief form is on `/find`. `/setup` is unchanged. | New accounts are on the classic flow (rollout is off), so they still need `/setup`. Routing a new account straight to `/find` is one line once the rollout is decided. |
| Near-copy across businesses rejects an idea | Only when the business's own words do not carry it. | Two installers that both ask for a room, a width and a photo are both evidenced; rejecting the second would punish a good niche. |
| "Try an example" inside the product | A static page of typed text, labelled fictional on every screen. | The project's rule is "no demo data in the product": nothing is stored in a workspace. |
| A separate feedback / event store, if needed | One small table, `funnel_events`, written once per logical event. | `activities` has no key to make an event unique, and needs a business. |
| Verified email status (accept-all and so on) | Only what exists is reported: unchecked, valid (the domain accepts mail), invalid. | No provider of mailbox verification is used, and none was added. |
| Remaining items | See section 7. | Not reached. |

## 5. Trying it, migrating it, taking it back

**Try it** (made-up businesses, no outside service, its own database):

```bash
pnpm demo        # then open http://127.0.0.1:3200, sign in as demo@radar.example / Demo-pass-1
```

This creates the database `radar_demo` afresh, starts the real web application and the real worker, and puts a fictional world (`tests/fixtures/world.ts`, `scripts/demo/install.ts`) in the place of the map search, the website reader and the model. It does not read this computer's development settings and does not touch `radar_dev`. The stand-ins refuse to load outside `APP_ENV=test`.

**Migration:** `drizzle/pg/0020_idea_flow.sql`. Additive only: two new tables (`run_authorizations`, `funnel_events`, both with forced row-level security, their policy, explicit grants and same-workspace references) and nullable columns on `opportunities` and `investigations`. Existing rows get no value: an older idea has `review_status` null, which is never read as a decision. Run by `pnpm db:migrate` as always (`pnpm dev` does it for `radar_dev`).

**Switching a workspace on** is `setFlow("ideas")` as that workspace. There is no button for it, on purpose.

**Taking it back:** `setFlow("classic")`. What the idea-first flow wrote stays readable. One thing to know before doing that for a workspace with open work: emails written in the idea-first flow that are still `ready` would be visible to the classic automation again if that workspace has `sendMode` on, because they are ordinary rows. Leave `sendMode` on `manual` (the default) when switching back, or withdraw the open emails first. The migration itself needs no rollback to disable the feature; dropping the two tables and the new columns removes it entirely.

## 6. Checklist

Milestone 1, baseline and guardrails
- [x] Baseline read and written down (section 2)
- [x] Rollout switch, server-enforced, default off
- [x] Tests for: no spend without scope, restart spends nothing, the last place of a run, a stopped run, premature writing, edit and approval
- [x] Stand-ins for every outside service
- [ ] Screenshots and sample outputs of the old flow

Milestone 2, the first working path
- [x] Offer → bounded research → two quotes → example → choose or pass → email → edit → recheck → approve
- [x] The three reference businesses (idea to review, already offered, saved without an email) and a thin one
- [x] Screens at 1440 px and 390 px
- [x] The same path in a real browser (`pnpm test:e2e:ideas`)

Milestone 3, hardening
- [x] Runner-up idea ("Try another idea" appears only for a different one)
- [x] Rewrite and Edit as separate, priced controls; the writing sample is passed as style only
- [x] Empty and error states on the review screen
- [x] A known contact can be added to a business without an email
- [x] Follow-up: never on its own, one when asked, none after any reply
- [ ] Approval also covering the mailbox, the signature and the footer
- [ ] A reply and its answer walked through in the browser (the demo worker does send a made-up reply)
- [ ] Sandbox delivery walked through in the browser (the demo seed has no sender details yet)
- [ ] One-click unsubscribe header; the 90-day rule across offers and aliases re-examined
- [ ] "Analyze my site"

Milestone 4, measure and package
- [x] Funnel events, once each
- [ ] Shadow credits and cost per selected idea as a report
- [ ] The labelled set of 30 cases and the blind comparison (needs human labels)
- [ ] Before/after screens; README and the diagrams of the other documents

## 7. What is open

1. **Nothing here has met a real model.** The prompts `ideas-1`, `idea-email-1` and `idea-check-1` have run against a stand-in only. Whether a real model returns ideas that pass these rules, and at what rate, is not known. A first paid run of about five businesses would say; it needs the founder's word.
2. **The quality of the ideas is unjudged.** The gates of the brief (8 of 10 strong cases surfaced, 60% preference) need a labelled set and a person's judgement. Not started.
3. **Approval does not yet cover the mailbox, the signature or the footer.** Changing the signature after approving does not revoke the approval.
4. **Replies** are handled by the existing code: an opt-out is honoured at once, any reply ends the sequence, an answer is drafted and waits. This was not reworked or walked through in the browser for this flow.
5. **Costs shown are ceilings**, worked out from the price list in `src/lib/ai/usage.ts`. That list was not checked against the provider's current prices.
6. **Legal and provider review** (what may be sent to whom, from which mailbox, in which country) is outside what code can settle and is not done.
7. The reviewer and the writer run on the strong model, as before. No cheaper model was tried.
