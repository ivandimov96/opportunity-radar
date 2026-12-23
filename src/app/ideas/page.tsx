import Link from "next/link";
import { redirect } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { Badge, Callout, EmptyState, Flash, Icon, PageHeader } from "@/components/ui";
import { IdeaPane, StatusChips, reasonText } from "@/components/idea-pane";
import { cancelRunAction, researchOneAction, reviewIdeaAction, setBusinessEmailAction, writeIdeaEmailAction } from "@/app/actions";
import { ideasFlow } from "@/lib/flow";
import { quotesFor, reviewList, searchBusy, searchForReview, writingBusy, type ReviewItem } from "@/lib/ideas/queries";
import { emailCeilingUsd, runForSearch, runIsOpen, ceilingsFor } from "@/lib/ideas/runs";
import { PASS_REASONS } from "@/lib/ideas/types";
import { getSettings } from "@/lib/settings";

export const metadata = { title: "Ideas" };

const OUTCOME: Record<string, { label: string; tone: "accent" | "warn" | "neutral" | "ok" }> = { review_idea: { label: "Idea to review", tone: "accent" }, resolve: { label: "To resolve", tone: "warn" }, watch: { label: "Watching", tone: "neutral" }, pass: { label: "Passed", tone: "neutral" } };
const DRAFT: Record<string, string> = { ready: "Email checked, waiting for you", needs_review: "Email held: needs your edit", approved: "Email approved, not sent", queued: "Email queued", sending: "Sending", sent: "Email sent", failed: "Sending failed", excluded: "Email set aside", bounced: "Bounced" };

function rowLabel(i: ReviewItem): { label: string; tone: "accent" | "warn" | "neutral" | "ok" } {
  if (i.researching) return { label: "Being researched", tone: "neutral" };
  if (i.draft) return { label: DRAFT[i.draft.status] ?? "Email", tone: i.draft.status === "sent" ? "ok" : "accent" };
  const chosen = i.ideas.find((x) => x.reviewStatus === "selected");
  if (chosen) return { label: "Idea chosen", tone: "ok" };
  if (i.business.status === "new") return { label: "Listed, not researched", tone: "neutral" };
  if (i.business.status === "failed" || i.business.status === "no_website") return { label: "Could not be read", tone: "warn" };
  return OUTCOME[i.assessment?.recommendation ?? "pass"] ?? OUTCOME.pass;
}

/**
 * The review workspace: the businesses of a run on the left, one of them on the right. Which one is open is
 * in the address (`b`), so Back, a reload and a shared link all land on the same business.
 */
export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ search?: string; b?: string; idea?: string; ok?: string; error?: string }> }) {
  if (!(await ideasFlow())) redirect("/businesses");
  const sp = await searchParams;
  const search = sp.search ? await searchForReview(sp.search) : null;
  // "Is anything still going?" is asked before the results are read: what finishes in between is then in the
  // results, and what is still going keeps the page refreshing.
  const writing = await writingBusy();
  const searching = search ? await searchBusy(search.id) : false;
  const items = await reviewList(search?.id ?? null);
  const run = search ? await runForSearch(search.id) : null;
  const busy = searching || items.some((i) => i.researching);
  const open = items.find((i) => i.business.id === sp.b) ?? null;
  const here = (b?: string, idea?: string) => `/ideas?${new URLSearchParams({ ...(search ? { search: search.id } : {}), ...(b ? { b } : {}), ...(idea ? { idea } : {}) }).toString()}`;
  const settings = await getSettings();
  const counts = { review: items.filter((i) => !i.researching && i.assessment?.recommendation === "review_idea").length, resolve: items.filter((i) => i.assessment?.recommendation === "resolve").length, pass: items.filter((i) => i.assessment?.recommendation === "pass").length, watch: items.filter((i) => i.assessment?.recommendation === "watch").length, listed: items.filter((i) => i.business.status === "new").length };

  return (
    <>
      <AutoRefresh active={busy || writing} label={writing && !busy ? "Writing" : "Researching"} />
      <PageHeader crumbs={[{ href: "/find", label: "Find" }, { label: search ? "Run" : "All ideas" }]} title={search ? search.name : "Ideas"} subtitle={search ? undefined : "Every business that was researched, the ones worth a look first."} actions={<Link href="/find" className="btn btn-ghost">New sample</Link>} />
      <Flash msg={sp.ok} />
      <Flash msg={sp.error} tone="bad" />

      {search && (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-ink-muted" role="status" aria-live="polite">
          {search.status === "failed" ? (
            <span className="text-bad">The search did not finish: {search.error ?? "no result"}.</span>
          ) : busy ? (
            <span>{search.status === "done" ? `Researching: ${run ? `${run.done} of ${run.reserved} done` : "under way"}.` : "Looking for businesses."} Results appear here as they finish; you can leave and come back.</span>
          ) : (
            <span>
              {run ? `${run.done} researched of ${run.maxResearch} allowed. ` : ""}
              {counts.review} to review · {counts.resolve} to resolve · {counts.watch} watching · {counts.pass} passed{counts.listed ? ` · ${counts.listed} listed and left alone` : ""}
            </span>
          )}
          {run && runIsOpen(run) && busy && (
            <form action={cancelRunAction}>
              <input type="hidden" name="runId" value={run.id} />
              <input type="hidden" name="returnTo" value={here()} />
              <button className="btn btn-ghost btn-sm">Stop the rest</button>
            </form>
          )}
        </div>
      )}

      {items.length === 0 ? (
        busy ? (
          <EmptyState icon="clock" title="Looking for businesses" description="This takes a minute or two. The page updates by itself." />
        ) : search ? (
          <EmptyState icon="info" title="Nothing was found for this search" description="No listing matched this kind of business in this place, or all of them are businesses you already have. Try a wider kind of business: for example the trade instead of a speciality." action={<Link href="/find" className="btn btn-primary">Change the search</Link>} />
        ) : (
          <EmptyState icon="target" title="No ideas yet" description="Start with a small sample: one search and research on up to five businesses." action={<Link href="/find" className="btn btn-primary">Preview a sample</Link>} />
        )
      ) : (
        <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
          <nav aria-label="Businesses" className={`surface divide-y divide-line ${open ? "hidden lg:block" : ""}`}>
            {items.map((i) => {
              const l = rowLabel(i);
              const best = i.ideas.find((x) => x.idea.eligible) ?? i.ideas[0];
              return (
                <Link key={i.business.id} href={here(i.business.id)} aria-current={open?.business.id === i.business.id ? "true" : undefined} className={`block px-4 py-3 min-h-[44px] hover:no-underline hover:bg-surface-2 ${open?.business.id === i.business.id ? "bg-accent-soft" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-ink text-[0.95rem] min-w-0 break-words">{i.business.name}</span>
                    <Badge tone={l.tone}>{l.label}</Badge>
                  </div>
                  <div className="text-sm text-ink-muted mt-0.5 line-clamp-2">{best && i.assessment?.recommendation === "review_idea" ? best.title : (i.assessment?.reason ?? i.business.statusMessage ?? i.business.city ?? "")}</div>
                </Link>
              );
            })}
          </nav>

          <div className={open ? "min-w-0" : "hidden lg:block min-w-0"}>
            {open ? <Detail item={open} ideaId={sp.idea} back={here()} self={(idea?: string) => here(open.business.id, idea)} offer={settings.offer} writing={writing} /> : <EmptyState icon="arrowRight" title="Choose a business" description="Each one shows what the business itself says, a small example of what you could do, and what is not known." />}
          </div>
        </div>
      )}
    </>
  );
}

async function Detail({ item, ideaId, back, self, offer, writing }: { item: ReviewItem; ideaId?: string; back: string; self: (idea?: string) => string; offer: string; writing: boolean }) {
  const { business, assessment } = item;
  const eligible = item.ideas.filter((i) => i.idea.eligible);
  const shown = item.ideas.find((i) => i.id === ideaId) ?? item.ideas.find((i) => i.reviewStatus === "selected") ?? eligible[0] ?? item.ideas[0] ?? null;
  const other = shown ? eligible.find((i) => i.id !== shown.id) : null;
  const quotes = shown ? await quotesFor(business.id, [...shown.idea.evidenceIds, ...shown.idea.contraryEvidenceIds]) : new Map();
  const pick = (ids: string[]) => ids.map((id) => quotes.get(id)).filter((q): q is NonNullable<typeof q> => Boolean(q));
  const where = [business.city, business.region].filter(Boolean).join(", ") || null;
  const cost = emailCeilingUsd();
  const researchCost = ceilingsFor(1, { withSearch: false });
  const backLink = (
    <Link href={back} className="lg:hidden inline-flex items-center gap-1 text-sm mb-3 min-h-[44px]">
      ← All businesses
    </Link>
  );
  const hidden = (opp?: string) => (
    <>
      {opp && <input type="hidden" name="opportunityId" value={opp} />}
      <input type="hidden" name="businessId" value={business.id} />
      <input type="hidden" name="returnTo" value={self(opp)} />
    </>
  );

  if (item.researching)
    return (
      <>
        {backLink}
        <EmptyState icon="clock" title={`Reading ${business.name}`} description={business.statusMessage ?? "Its website is being read. This page updates by itself."} />
      </>
    );

  // No idea on record: say which of the reasons it is, and offer the one sensible next step.
  if (!shown) {
    const noEmail = assessment?.route === "missing";
    return (
      <>
        {backLink}
        <article className="surface p-5 md:p-7 max-w-[760px]">
          <p className="text-sm text-ink-muted">
            <span className="font-semibold text-ink">{business.name}</span>
            {where && <span> · {where}</span>}
          </p>
          <h2 className="font-serif text-[1.45rem] leading-tight mt-1.5">{business.status === "new" ? "Listed, not researched" : noEmail ? "Saved without an email" : assessment?.recommendation === "watch" ? "Not enough for an idea yet" : business.status === "failed" || business.status === "no_website" ? "Its website could not be read" : "No idea held up"}</h2>
          <p className="mt-2 text-[0.97rem] text-ink-muted leading-relaxed">{business.status === "new" ? "This business was found by the search and left alone: the run had no place left for it. Nothing was spent on it." : (assessment?.reason ?? business.statusMessage ?? "")}</p>
          {assessment && <div className="mt-4"><StatusChips a={assessment} /></div>}
          {noEmail && business.status !== "new" && (
            <form action={setBusinessEmailAction} className="mt-5 space-y-2">
              {hidden()}
              <label className="label" htmlFor="known-email">Add a business contact you know</label>
              <div className="flex flex-wrap gap-2">
                <input id="known-email" name="email" type="email" required className="input flex-1 min-w-[220px]" placeholder="office@their-domain.com" />
                <button className="btn btn-ghost">Save the address</button>
              </div>
              <p className="hint">Only an address you have a real source for. It is saved as “added by you” and checked; nothing is researched or sent by saving it. Addresses are never guessed.</p>
            </form>
          )}
          {(business.status === "new" || noEmail || business.status === "failed") && business.website && (
            <form action={researchOneAction} className="mt-5">
              {hidden()}
              <button className="btn btn-primary">{business.status === "new" ? "Research this business" : "Research in full"}</button>
              <p className="hint">One business: at most {researchCost.ceilings.crawlCredits} page credits{researchCost.known && researchCost.ceilings.aiUsd > 0 ? ` and $${researchCost.ceilings.aiUsd.toFixed(2)} for the model` : ""}. Counts as one researched business of your plan.</p>
            </form>
          )}
          <p className="mt-5 text-sm"><Link href={`/businesses/${business.id}`}>Everything on record about this business</Link></p>
        </article>
      </>
    );
  }

  const status = shown.reviewStatus;
  const byRule = (shown.reviewReason ?? "").startsWith("rule:");
  const emailed = item.draft && ["queued", "sending", "sent", "bounced"].includes(item.draft.status);
  return (
    <>
      {backLink}
      <IdeaPane
        business={business.name}
        where={where}
        title={shown.title}
        idea={shown.idea}
        quotes={pick(shown.idea.evidenceIds.filter((id) => !shown.idea.contraryEvidenceIds.includes(id)))}
        contrary={pick(shown.idea.contraryEvidenceIds)}
        assessment={assessment}
        offer={offer}
        note={
          <>
            {item.draft && (
              <Callout tone={item.draft.status === "needs_review" || item.draft.status === "failed" ? "warn" : "ok"} title={DRAFT[item.draft.status] ?? "Email"} action={<Link href={`/outreach/${item.draft.id}`} className="btn btn-ghost btn-sm">Open the email</Link>}>
                {item.draft.subject ? `Subject: ${item.draft.subject}` : null}
              </Callout>
            )}
            {status === "passed" && <Callout tone="neutral" title={byRule ? "Set aside by the checks" : "You passed on this idea"}>{byRule ? reasonText(shown.reviewReason!) : shown.reviewReason ? ((PASS_REASONS as Record<string, string>)[shown.reviewReason] ?? shown.reviewReason) : "No reason given."}</Callout>}
            {status === "watch" && <Callout tone="neutral" title="Watching">{byRule ? reasonText(shown.reviewReason!) : "Saved for later."} Nothing is researched or written for it on its own, and watching costs nothing.</Callout>}
            <details>
              <summary className="disclosure text-sm font-semibold cursor-pointer">Why it stands where it stands</summary>
              <dl className="mt-2 grid grid-cols-[auto_auto_1fr] gap-x-3 gap-y-1 text-sm">
                {(Object.entries(shown.idea.rubric) as [string, { score: number; reason: string }][]).map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="capitalize text-ink-muted">{k}</dt>
                    <dd className="font-semibold">{v.score} of 2</dd>
                    <dd className="text-ink-muted">{v.reason}</dd>
                  </div>
                ))}
              </dl>
              <p className="hint">These compare ideas with each other. They are not a chance of a reply.</p>
              <p className="mt-2 text-sm"><Link href={`/businesses/${business.id}`}>All the research on this business</Link></p>
            </details>
          </>
        }
        actions={
          emailed ? (
            <p className="text-sm text-ink-muted">This business was emailed about this idea. The conversation is under <Link href="/outreach">Conversations</Link>.</p>
          ) : status === "selected" ? (
            <div className="space-y-3">
              {!item.draft && writing && <p className="text-sm text-ink-muted" role="status">The email is being written and checked. This page updates by itself.</p>}
              {!item.draft && !writing && (
                <form action={writeIdeaEmailAction} className="flex flex-wrap items-center gap-3">
                  {hidden(shown.id)}
                  <button className="btn btn-primary" disabled={cost === null}>Write the email</button>
                  <span className="text-sm text-ink-muted">{cost === null ? "Writing is not available: the model or its price is not set up." : `One email, written once and checked: at most $${cost.toFixed(2)}. Nothing is sent.`}</span>
                </form>
              )}
              {item.draft && ["ready", "needs_review", "approved", "excluded", "failed"].includes(item.draft.status) && (
                <form action={writeIdeaEmailAction} className="flex flex-wrap items-center gap-2">
                  {hidden(shown.id)}
                  <label className="sr-only" htmlFor="feedback">What should be different</label>
                  <input id="feedback" name="feedback" className="input flex-1 min-w-[200px]" placeholder="Rewrite: what should be different? (same idea)" maxLength={300} />
                  <button className="btn btn-ghost" disabled={cost === null}>Rewrite{cost !== null ? ` (at most $${cost.toFixed(2)})` : ""}</button>
                </form>
              )}
              <form action={reviewIdeaAction}>
                {hidden(shown.id)}
                <input type="hidden" name="decision" value="undo" />
                <button className="btn btn-ghost btn-sm">Take back my choice</button>
              </form>
            </div>
          ) : status === "pending" && shown.idea.eligible ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <form action={reviewIdeaAction}>
                  {hidden(shown.id)}
                  <input type="hidden" name="decision" value="select" />
                  <button className="btn btn-primary">Use this idea</button>
                </form>
                {other && (
                  <Link href={self(other.id)} className="btn btn-ghost">
                    Try another idea
                  </Link>
                )}
                <form action={reviewIdeaAction}>
                  {hidden(shown.id)}
                  <input type="hidden" name="decision" value="watch" />
                  <button className="btn btn-ghost">Watch</button>
                </form>
              </div>
              <form action={reviewIdeaAction} className="flex flex-wrap items-center gap-2" aria-label="Pass on this idea">
                {hidden(shown.id)}
                <input type="hidden" name="decision" value="pass" />
                <span className="text-sm text-ink-muted">Pass because:</span>
                {(Object.entries(PASS_REASONS) as [string, string][]).map(([k, label]) => (
                  <button key={k} name="reason" value={k} className="btn btn-ghost btn-sm">
                    {label}
                  </button>
                ))}
              </form>
              <p className="hint">Choosing an idea costs nothing and writes nothing. You are asked again before an email is written.</p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {!byRule && (
                <form action={reviewIdeaAction}>
                  {hidden(shown.id)}
                  <input type="hidden" name="decision" value="undo" />
                  <button className="btn btn-ghost">
                    <Icon name="refresh" className="w-4 h-4" /> Undo
                  </button>
                </form>
              )}
              {byRule && status !== "watch" && (
                <form action={reviewIdeaAction}>
                  {hidden(shown.id)}
                  <input type="hidden" name="decision" value="watch" />
                  <button className="btn btn-ghost">Watch instead</button>
                </form>
              )}
              <span className="text-sm text-ink-muted">No email is written for this one.</span>
            </div>
          )
        }
      />
      {assessment?.route === "missing" && shown.idea.eligible && (
        <form action={setBusinessEmailAction} className="surface p-5 mt-4 max-w-[760px] space-y-2">
          {hidden()}
          <label className="label" htmlFor="known-email-2">No usable email was found. Add a business contact you know</label>
          <div className="flex flex-wrap gap-2">
            <input id="known-email-2" name="email" type="email" required className="input flex-1 min-w-[220px]" placeholder="office@their-domain.com" />
            <button className="btn btn-ghost">Save the address</button>
          </div>
          <p className="hint">Saved as “added by you” and checked. Addresses are never guessed, and saving one sends nothing.</p>
        </form>
      )}
    </>
  );
}
