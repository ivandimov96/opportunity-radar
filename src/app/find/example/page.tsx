import Link from "next/link";
import { Badge, Callout, PageHeader } from "@/components/ui";
import { IdeaPane } from "@/components/idea-pane";
import { EXAMPLE_CASES, EXAMPLE_OFFER, EXAMPLE_TARGET } from "@/lib/ideas/example-data";

export const metadata = { title: "An example" };

/** Three made-up businesses on the real review screen. Costs nothing, stores nothing, sends nothing. */
export default async function ExamplePage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const sp = await searchParams;
  const chosen = EXAMPLE_CASES.find((c) => c.key === sp.c) ?? EXAMPLE_CASES[0];
  return (
    <>
      <PageHeader crumbs={[{ href: "/find", label: "Find" }, { label: "Example" }]} title="An example, with made-up businesses" subtitle="This is what a run looks like. Nothing here is real, nothing was searched, and nothing was spent." />
      <Callout tone="warn" title="Fictional">
        The seller, the three businesses and their websites do not exist. Example offer: “{EXAMPLE_OFFER}” Example target: {EXAMPLE_TARGET}
      </Callout>
      <div className="mt-5 grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
        <nav aria-label="Example results" className={`surface divide-y divide-line ${sp.c ? "hidden lg:block" : ""}`}>
          {EXAMPLE_CASES.map((c) => (
            <Link key={c.key} href={`/find/example?c=${c.key}`} aria-current={c.key === chosen.key ? "true" : undefined} className={`block px-4 py-3 hover:no-underline hover:bg-surface-2 ${c.key === chosen.key ? "bg-accent-soft" : ""}`}>
              <div className="font-semibold text-ink text-[0.95rem]">{c.business}</div>
              <div className="text-sm text-ink-muted">{c.outcome}</div>
            </Link>
          ))}
        </nav>
        <div className={sp.c ? "" : "hidden lg:block"}>
          <Link href="/find/example" className="lg:hidden inline-flex items-center gap-1 text-sm mb-3">
            ← All three examples
          </Link>
          <IdeaPane
            fictional
            business={chosen.business}
            where={chosen.where}
            title={chosen.title}
            idea={chosen.idea}
            quotes={chosen.quotes}
            contrary={chosen.contrary}
            assessment={chosen.assessment}
            offer={EXAMPLE_OFFER}
            note={
              chosen.email ? (
                <section aria-label="The email this idea would become" className="rounded-[var(--radius)] border border-line p-4">
                  <h3 className="text-sm font-semibold text-ink mb-2">The email this idea could become, once you choose it</h3>
                  <p className="text-sm text-ink-muted mb-2">Subject: {chosen.email.subject}</p>
                  <p className="whitespace-pre-line text-[0.95rem] leading-relaxed text-ink">{chosen.email.body}</p>
                </section>
              ) : (
                <Callout tone="info" title="No email is written for this one">
                  {chosen.assessment.reason}
                </Callout>
              )
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral">Example only: the buttons of a real result appear here</Badge>
                <Link href="/find" className="btn btn-primary">
                  Find real businesses
                </Link>
              </div>
            }
          />
        </div>
      </div>
    </>
  );
}
