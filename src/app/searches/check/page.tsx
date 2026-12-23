import Link from "next/link";
import { Badge, Callout, EmptyState, Flash, PageHeader } from "@/components/ui";
import { labelCheckAction } from "@/app/actions";
import { listChecks, tally, type CheckOutcome, type CheckRow } from "@/lib/search-checks";

export const metadata = { title: "Search check" };

type Tone = "ok" | "warn" | "bad" | "neutral" | "accent";
const OUTCOME: Record<CheckOutcome, { label: string; tone: Tone; hint: string }> = {
  match: { label: "Match", tone: "ok", hint: "The page shows everything that is required" },
  unknown: { label: "Not shown", tone: "warn", hint: "Something required is not on the page" },
  reject: { label: "Rejected", tone: "bad", hint: "The page says the opposite of something required" },
  dead: { label: "Could not be read", tone: "neutral", hint: "The site did not load or has almost no text" },
};
const SOURCE: Record<string, string> = { maps: "Map listings", web: "Web search" };
const ANSWER: Record<string, { label: string; tone: Tone }> = { yes: { label: "Yes", tone: "ok" }, no: { label: "No", tone: "bad" }, unknown: { label: "Not shown", tone: "neutral" } };

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "–");

/** Two buttons for one question about a business; pressing the chosen one again takes the answer back. */
function Label({ row, field, question, returnTo }: { row: CheckRow; field: "fits" | "isAlive"; question: string; returnTo: string }) {
  const current = field === "fits" ? row.fits : row.isAlive;
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-ink-muted">{question}</span>
      {(["yes", "no"] as const).map((v) => (
        <form key={v} action={labelCheckAction}>
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="field" value={field} />
          <input type="hidden" name="value" value={current === v ? "" : v} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <button className={`btn btn-sm ${current === v ? "btn-primary" : "btn-ghost"}`} aria-pressed={current === v}>
            {v === "yes" ? "Yes" : "No"}
          </button>
        </form>
      ))}
    </div>
  );
}

/**
 * The businesses that were checked against a seller's criteria before any research, with what the check said
 * and room for a person to say whether it was right. Nothing on this page costs anything or starts any work.
 */
export default async function SearchCheckPage({ searchParams }: { searchParams: Promise<{ seller?: string; outcome?: string; source?: string; ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const all = await listChecks();
  const sellers = [...new Map(all.map((r) => [r.profileKey, r.seller])).entries()];
  const shown = all.filter((r) => (!sp.seller || r.profileKey === sp.seller) && (!sp.outcome || r.outcome === sp.outcome) && (!sp.source || r.source === sp.source));
  const here = (over: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ seller: sp.seller, outcome: sp.outcome, source: sp.source, ...over })) if (v) q.set(k, v);
    const s = q.toString();
    return `/searches/check${s ? `?${s}` : ""}`;
  };
  const total = tally(all);
  const chip = (active: boolean) => `rounded-full border px-3 py-1 text-sm ${active ? "border-accent bg-accent/10 font-semibold" : "border-line text-ink-muted hover:text-ink"}`;

  return (
    <>
      <PageHeader crumbs={[{ href: "/searches", label: "Searches" }, { label: "Search check" }]} title="Search check" subtitle="Businesses checked against a seller's criteria on one page of their website, before any research. Say for each whether the check was right." />
      <Flash msg={sp.ok} />
      <Flash msg={sp.error} tone="bad" />

      {all.length === 0 ? (
        <EmptyState title="Nothing has been checked yet" description="Results of a search check appear here once they are brought in." />
      ) : (
        <>
          <div className="mb-4">
            <Callout tone="info" title={`${total.labelled} of ${total.checked} judged by you`}>
              {total.matchesLabelled > 0 ? (
                <>
                  Of the {total.matchesLabelled} matches you judged, {total.matchesRight} fit ({pct(total.matchesRight, total.matchesLabelled)}).{" "}
                </>
              ) : (
                <>Start with the matches: they show how often the check is right. </>
              )}
              {total.rejectsLabelled > 0 && (
                <>
                  Of the {total.rejectsLabelled} rejections you judged, {total.rejectsWrong} fit after all.{" "}
                </>
              )}
              {total.unknownsLabelled > 0 && (
                <>
                  Of the {total.unknownsLabelled} &quot;not shown&quot; you judged, {total.unknownsFit} fit.
                </>
              )}
            </Callout>
          </div>

          <div className="mb-5 overflow-x-auto rounded-[var(--radius)] border border-line">
            <table className="w-full text-sm">
              <thead className="text-left text-ink-muted">
                <tr className="border-b border-line">
                  <th className="px-3 py-2 font-semibold">Seller</th>
                  <th className="px-3 py-2 font-semibold">Found through</th>
                  <th className="px-3 py-2 text-right font-semibold">Checked</th>
                  <th className="px-3 py-2 text-right font-semibold">Match</th>
                  <th className="px-3 py-2 text-right font-semibold">Not shown</th>
                  <th className="px-3 py-2 text-right font-semibold">Rejected</th>
                  <th className="px-3 py-2 text-right font-semibold">Not read</th>
                  <th className="px-3 py-2 text-right font-semibold">Matches that fit</th>
                </tr>
              </thead>
              <tbody>
                {sellers.flatMap(([key, seller]) =>
                  (["maps", "web"] as const).map((source) => {
                    const t = tally(all.filter((r) => r.profileKey === key && r.source === source));
                    if (!t.checked) return null;
                    return (
                      <tr key={`${key}:${source}`} className="border-b border-line last:border-0">
                        <td className="px-3 py-2">{source === "maps" ? seller : ""}</td>
                        <td className="px-3 py-2">
                          <Link href={here({ seller: key, source, outcome: undefined })} className="underline">
                            {SOURCE[source]}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.checked}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.byOutcome.match}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.byOutcome.unknown}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.byOutcome.reject}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.byOutcome.dead}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{t.matchesLabelled ? `${t.matchesRight} of ${t.matchesLabelled}` : "not judged"}</td>
                      </tr>
                    );
                  }),
                )}
              </tbody>
            </table>
          </div>

          <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Filter">
            <Link href={here({ seller: undefined })} className={chip(!sp.seller)}>
              All sellers
            </Link>
            {sellers.map(([key, seller]) => (
              <Link key={key} href={here({ seller: key })} className={chip(sp.seller === key)} title={seller}>
                {seller.length > 44 ? `${seller.slice(0, 42)}…` : seller}
              </Link>
            ))}
            <span className="mx-1 h-5 w-px bg-line" aria-hidden />
            <Link href={here({ outcome: undefined })} className={chip(!sp.outcome)}>
              Every outcome
            </Link>
            {(Object.keys(OUTCOME) as CheckOutcome[]).map((o) => (
              <Link key={o} href={here({ outcome: o })} className={chip(sp.outcome === o)} title={OUTCOME[o].hint}>
                {OUTCOME[o].label} ({all.filter((r) => r.outcome === o && (!sp.seller || r.profileKey === sp.seller) && (!sp.source || r.source === sp.source)).length})
              </Link>
            ))}
            {sp.source && (
              <Link href={here({ source: undefined })} className={chip(true)}>
                {SOURCE[sp.source] ?? sp.source} ×
              </Link>
            )}
          </nav>

          {shown.length === 0 && <EmptyState compact title="Nothing matches this filter" />}
          <ul className="space-y-3">
            {shown.map((r) => (
              <li key={r.id} id={`c-${r.id}`} className="scroll-mt-4 rounded-[var(--radius)] border border-line bg-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                        {r.name ?? r.domain}
                      </a>
                      <Badge tone={OUTCOME[r.outcome as CheckOutcome]?.tone ?? "neutral"} title={OUTCOME[r.outcome as CheckOutcome]?.hint}>
                        {OUTCOME[r.outcome as CheckOutcome]?.label ?? r.outcome}
                      </Badge>
                      <Badge>{SOURCE[r.source] ?? r.source}</Badge>
                    </div>
                    <div className="mt-1 text-xs text-ink-faint">
                      {r.domain} · found by &quot;{r.foundBy}&quot;, position {r.position}
                    </div>
                    {r.what && <p className="mt-2 text-sm">{r.what}</p>}
                    {r.outcome === "dead" && <p className="mt-2 text-sm text-ink-muted">{r.aliveReason ?? r.why}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <Label row={r} field="fits" question="Does it fit this seller?" returnTo={`${here({})}#c-${r.id}`} />
                    <Label row={r} field="isAlive" question="Is it a working business?" returnTo={`${here({})}#c-${r.id}`} />
                  </div>
                </div>
                {r.answers.length > 0 && (
                  <table className="mt-3 w-full text-sm">
                    <tbody>
                      {r.answers.map((a) => {
                        const wrong = a.answer !== "unknown" && a.answer !== a.want;
                        return (
                          <tr key={a.id} className="border-t border-line align-top">
                            <td className="w-[38%] py-2 pr-3">
                              {a.text}
                              <span className="ml-1 text-xs text-ink-faint">
                                ({a.weight === "must" ? "required" : "nice to have"}; wanted: {a.want})
                              </span>
                            </td>
                            <td className="w-24 py-2 pr-3">
                              <Badge tone={a.answer === "unknown" ? "neutral" : wrong ? "bad" : "ok"}>{ANSWER[a.answer].label}</Badge>
                            </td>
                            <td className="py-2 text-ink-muted">
                              {a.quoteMissing ? <span className="text-xs">The check answered, but its quote is not on the page, so it does not count.</span> : a.quote ? <q>{a.quote}</q> : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
