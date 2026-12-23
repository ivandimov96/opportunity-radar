import Link from "next/link";
import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { runAuthorizations, searches } from "@/db/schema";
import { Badge, Callout, Card, EmptyLine, Flash, PageHeader, fmtRelative } from "@/components/ui";
import { cancelRunAction, saveBriefAction, startSampleAction } from "@/app/actions";
import { ideasFlow } from "@/lib/flow";
import { placeLabel, previewSample, resolvePlace } from "@/lib/ideas/sample";
import { runIsOpen, SAMPLE_SIZE } from "@/lib/ideas/runs";
import { FIRST_STEPS } from "@/lib/seller";
import { getSettings } from "@/lib/settings";
import { workspaceId } from "@/lib/workspace";

export const metadata = { title: "Find" };

const money = (n: number) => (n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);

/**
 * Find: the offer and the audience as one editable brief, a preview of what a sample can cost (worked out
 * here, nothing is called), and one button that starts one search and research on at most five businesses.
 */
export default async function FindPage({ searchParams }: { searchParams: Promise<{ kind?: string; place?: string; country?: string; region?: string; ok?: string; error?: string; edit?: string }> }) {
  if (!(await ideasFlow())) redirect("/searches/new");
  const sp = await searchParams;
  const settings = await getSettings();
  const db = await getDb();
  const ws = await workspaceId();
  const kind = (sp.kind ?? settings.targetKinds[0] ?? "").trim();
  const placeText = (sp.place ?? settings.targetPlaces[0]?.city ?? "").trim();
  const place = placeText ? resolvePlace(placeText, sp.country ?? null, sp.region ?? null) : null;
  const hasOffer = settings.offer.trim().length >= 12;
  const preview = await previewSample(SAMPLE_SIZE);
  const ready = hasOffer && kind.length >= 3 && place?.status === "one" && !preview.blocked;
  const runs = await db.select({ run: runAuthorizations, search: searches }).from(runAuthorizations).leftJoin(searches, eq(searches.id, runAuthorizations.searchId)).where(eq(runAuthorizations.workspaceId, ws)).orderBy(desc(runAuthorizations.createdAt)).limit(8);
  const editing = !hasOffer || sp.edit === "1";

  return (
    <>
      <PageHeader title="Find" subtitle="Say what you could do for a customer and who would find it useful. Then look at a small sample before anything bigger." actions={<Link href="/find/example" className="btn btn-ghost">Try an example (free)</Link>} />
      <Flash msg={sp.ok} />
      <Flash msg={sp.error} tone="bad" />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start">
        <Card title="Your offer" description="One or two sentences. This is the whole of what an idea may promise in your name." actions={!editing ? <Link href="/find?edit=1" className="btn btn-ghost btn-sm">Edit</Link> : undefined}>
          {editing ? (
            <form action={saveBriefAction} className="space-y-4">
              <div>
                <label className="label" htmlFor="offer">What could you make or do for a customer?</label>
                <textarea id="offer" name="offer" rows={3} required minLength={12} maxLength={600} defaultValue={settings.offer} className="input w-full" placeholder="I build quote forms for installers that send the result to their existing inbox." />
                <p className="hint">Only what you write here is used. Nothing about results, clients or years of experience is assumed.</p>
              </div>
              <div>
                <label className="label" htmlFor="kinds">Who would find this useful?</label>
                <input id="kinds" name="kinds" defaultValue={settings.targetKinds.join(", ")} className="input w-full" placeholder="window shade installers, awning fitters" />
                <p className="hint">Kinds of business, separated by commas.</p>
              </div>
              <details>
                <summary className="disclosure text-sm font-semibold cursor-pointer">Optional details</summary>
                <div className="mt-3 space-y-4">
                  <div>
                    <label className="label" htmlFor="offerResult">What does a customer get out of it?</label>
                    <input id="offerResult" name="offerResult" defaultValue={settings.offerResult} className="input w-full" />
                  </div>
                  <div>
                    <label className="label" htmlFor="firstStep">What can you send if someone says yes?</label>
                    <select id="firstStep" name="firstStep" defaultValue={settings.firstStep} className="input w-full">
                      <option value="">Not said</option>
                      {Object.entries(FIRST_STEPS).map(([k, v]) => (
                        <option key={k} value={k}>{v.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="label" htmlFor="fitSigns">A sign of a good fit, or a reason to skip</label>
                    <input id="fitSigns" name="fitSigns" defaultValue={settings.fitSigns} className="input w-full" placeholder="asks customers to send measurements or photos" />
                  </div>
                  <div>
                    <label className="label" htmlFor="voiceSamples">An email you wrote, as an example of your voice</label>
                    <textarea id="voiceSamples" name="voiceSamples" rows={3} defaultValue={settings.voiceSamples} className="input w-full" />
                    <p className="hint">Only the style is used: never its names, results, links or promises. Leave out other people’s details.</p>
                  </div>
                </div>
              </details>
              <div className="flex gap-2">
                <button className="btn btn-primary">Save</button>
                {hasOffer && <Link href="/find" className="btn btn-ghost">Cancel</Link>}
              </div>
            </form>
          ) : (
            <div className="space-y-2">
              <p className="text-[1rem] leading-relaxed text-ink">{settings.offer}</p>
              {settings.offerResult && <p className="text-sm text-ink-muted">Customers get: {settings.offerResult}</p>}
              {settings.firstStep && <p className="text-sm text-ink-muted">If they say yes, you send: {FIRST_STEPS[settings.firstStep as keyof typeof FIRST_STEPS]?.label.toLowerCase()}.</p>}
              <p className="hint">Editing the offer does not change searches already started: each keeps the offer as it stood.</p>
            </div>
          )}
        </Card>

        <Card title="A sample" description={`One search, then research on at most ${preview.n} of what it finds. Fewer good results is a normal outcome.`}>
          {/* GET: choosing the kind and the place only redraws the preview. Nothing is called and nothing is spent. */}
          <form method="get" action="/find" className="space-y-4" aria-label="Preview a sample">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="kind">Kind of business</label>
                <input id="kind" name="kind" defaultValue={kind} required className="input w-full" placeholder="window shade installers" list="kinds-known" />
                <datalist id="kinds-known">{settings.targetKinds.map((k) => <option key={k} value={k} />)}</datalist>
              </div>
              <div>
                <label className="label" htmlFor="place">Town or city</label>
                <input id="place" name="place" defaultValue={placeText} required className="input w-full" placeholder="Brooklyn" aria-describedby="place-help" aria-invalid={place?.status === "none" ? true : undefined} />
              </div>
            </div>
            <button className="btn btn-ghost">Preview search</button>
          </form>

          <div className="mt-4" aria-live="polite">
            {place?.status === "none" && (
              <Callout tone="warn" title={`“${placeText}” is not a place we know`}>
                <span id="place-help">Check the spelling, or try the nearest larger town. Nothing was searched.</span>
              </Callout>
            )}
            {place?.status === "many" && (
              <Callout tone="info" title={`Which ${placeText}?`}>
                <ul className="mt-1 flex flex-wrap gap-2">
                  {place.options.map((p) => (
                    <li key={`${p.country}-${p.region}-${p.name}`}>
                      <Link className="btn btn-ghost btn-sm" href={`/find?kind=${encodeURIComponent(kind)}&place=${encodeURIComponent(p.name)}&country=${p.country}&region=${encodeURIComponent(p.region ?? "")}`}>{placeLabel(p)}</Link>
                    </li>
                  ))}
                </ul>
              </Callout>
            )}
            {!hasOffer && <Callout tone="info">Say what you offer first: an idea can only be as specific as the offer it rests on.</Callout>}
            {place?.status === "one" && kind.length >= 3 && hasOffer && (
              <div className="rounded-[var(--radius)] border border-line p-4 space-y-3">
                <p className="text-[0.97rem] text-ink leading-relaxed">
                  Find <strong>{kind}</strong> in <strong>{placeLabel(place.place)}</strong> and read the websites of up to <strong>{preview.n}</strong> of them, looking for something specific you could do for each.
                </p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-ink-muted">The search</dt>
                  <dd>1 page of listings, at most {preview.ceilings.searchCredits} search credits</dd>
                  <dt className="text-ink-muted">Reading websites</dt>
                  <dd>at most {preview.ceilings.crawlCredits} page credits (a business with no email stops after 2)</dd>
                  <dt className="text-ink-muted">Research model</dt>
                  <dd>{preview.priceKnown ? `at most ${money(preview.ceilings.aiUsd)}` : "price not known"}</dd>
                  <dt className="text-ink-muted">Your plan</dt>
                  <dd>
                    {preview.planLabel}: {preview.searchesLeft === null ? "no limit on searches" : `${preview.searchesLeft} search${preview.searchesLeft === 1 ? "" : "es"} left`}, {preview.researchLeft === null ? "no limit on research" : `${preview.researchLeft} researched business${preview.researchLeft === 1 ? "" : "es"} left`} this month
                  </dd>
                  <dt className="text-ink-muted">Not included</dt>
                  <dd>Writing an email (you ask for each one) and sending (always your own click)</dd>
                </dl>
                <p className="hint">These are ceilings, not an estimate of the bill: what is actually spent is recorded and is usually much less. It stops by itself at {preview.n} businesses. It does not promise {preview.n} emails.</p>
                {preview.blocked ? (
                  <Callout tone="warn" title="This cannot be started now">{preview.blocked}</Callout>
                ) : (
                  <form action={startSampleAction}>
                    <input type="hidden" name="kind" value={kind} />
                    <input type="hidden" name="place" value={place.place.name} />
                    <input type="hidden" name="country" value={place.place.country} />
                    <input type="hidden" name="region" value={place.place.region ?? ""} />
                    <input type="hidden" name="n" value={preview.n} />
                    <input type="hidden" name="lookFor" value={settings.fitSigns} />
                    <button className="btn btn-primary btn-lg" disabled={!ready}>Research up to {preview.n} businesses</button>
                  </form>
                )}
              </div>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-6">
        <Card title="Recent runs" padded={false}>
          {runs.length === 0 ? (
            <div className="p-5">
              <EmptyLine>No run yet. Preview a sample above, or <Link href="/find/example">look at an example</Link> first.</EmptyLine>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {runs.map(({ run, search }) => (
                <li key={run.id} className="px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <Link href={search ? `/ideas?search=${search.id}` : "/ideas"} className="font-semibold text-ink">{search?.name ?? "One business"}</Link>
                    <div className="text-sm text-ink-muted">
                      {run.done} of {run.maxResearch} researched · started {fmtRelative(run.createdAt)}
                    </div>
                  </div>
                  <Badge tone={run.status === "cancelled" ? "warn" : runIsOpen(run) ? "accent" : "neutral"}>{run.status === "cancelled" ? "Stopped" : runIsOpen(run) ? "Running" : run.status === "finished" ? "Finished" : "Closed"}</Badge>
                  {runIsOpen(run) && (
                    <form action={cancelRunAction}>
                      <input type="hidden" name="runId" value={run.id} />
                      <button className="btn btn-ghost btn-sm">Stop</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <p className="hint mt-3">
          Have a list already? <Link href="/import">Import a CSV</Link>. Saved businesses can be researched one at a time from <Link href="/businesses">Saved</Link>.
        </p>
      </div>
    </>
  );
}
