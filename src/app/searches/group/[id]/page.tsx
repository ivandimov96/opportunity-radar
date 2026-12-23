import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { searches } from "@/db/schema";
import { AutoRefresh } from "@/components/auto-refresh";
import { Card, PageHeader, StatusPill } from "@/components/ui";
import { workspaceId } from "@/lib/workspace";

export const metadata = { title: "Search" };

/**
 * Searches started together, one per city, shown as the one search the person asked for: what was asked,
 * the total so far, and a line per city that opens that city's results.
 */
export default async function SearchGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const db = await getDb();
  const rows = await db.select().from(searches).where(and(eq(searches.workspaceId, await workspaceId()), sql`${searches.filters} ->> 'groupId' = ${id}`)).orderBy(asc(searches.createdAt));
  if (!rows.length) notFound();
  const first = rows[0];
  const what = first.filters?.customCategory?.trim() || first.name.split(" · ")[0];
  const running = rows.filter((r) => r.status === "queued" || r.status === "running").length;
  const failed = rows.filter((r) => r.status === "failed").length;
  const fit = rows.some((r) => r.filters?.fitCheck);
  const found = rows.reduce((n, r) => n + (r.stats?.total ?? 0), 0);
  const wanted = rows.length * first.maxResults;
  const research = first.autoInvestigate ? (first.filters?.autoInvestigateLimit ?? first.maxResults) : 0;
  const facts: [string, string][] = [
    ["Cities", String(rows.length)],
    [fit ? "That fit" : "Found", `${found} of ${wanted}`],
    ["In each city", `Up to ${first.maxResults}`],
    ["Research", research ? `The best ${research} in each city` : "List only"],
  ];
  return (
    <>
      <AutoRefresh active={running > 0} label="Searching" />
      <PageHeader crumbs={[{ href: "/searches", label: "Searches" }, { label: "Several cities" }]} title={`${what} · ${rows.length} cities`} actions={<Link href="/searches/new" className="btn">New search</Link>} />
      <div className="grid gap-3 sm:grid-cols-4 mb-5">
        {facts.map(([label, value]) => (
          <div key={label} className="surface px-4 py-3">
            <div className="text-xs text-ink-muted">{label}</div>
            <div className="text-lg font-semibold tabular-nums mt-0.5">{value}</div>
          </div>
        ))}
      </div>
      <p className="text-sm text-ink-muted mb-3" role="status" aria-live="polite">
        {running > 0 ? `${rows.length - running} of ${rows.length} cities finished.` : `All ${rows.length} cities finished${failed ? `; ${failed} did not complete` : ""}.`}
      </p>
      <Card padded={false}>
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>City</th>
                <th>Status</th>
                <th className="text-right">{fit ? "That fit" : "Found"}</th>
                <th>How it went</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const st = r.stats;
                const went = r.status === "failed" ? (r.error ?? "Did not complete") : r.status !== "done" ? "" : st?.fit ? `${st.fit.checked} websites checked` : st?.fill ? (st.fill.stopped === "reached" ? (st.fill.places.length > 1 ? `Also looked in ${st.fill.places.slice(1).join(", ")}` : "") : st.fill.stopped === "exhausted" ? "No more to find here" : st.fill.stopped === "ceiling" ? "Stopped at its page limit" : "The search credits ran out") : "";
                return (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/searches/${r.id}`} className="row-link">
                        {[r.city, r.region].filter(Boolean).join(", ")}
                      </Link>
                    </td>
                    <td>
                      <StatusPill status={r.status} />
                    </td>
                    <td className="text-right tabular-nums">{r.status === "done" ? `${st?.total ?? 0} of ${r.maxResults}` : "–"}</td>
                    <td className="text-ink-muted">{went}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
