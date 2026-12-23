/**
 * Today, in the idea-first flow: what is waiting, in the order it matters. People who wrote back and things
 * that were promised come first; then ideas to judge; then emails that wait for a decision. One row, one
 * next action. No counters to admire.
 */
import Link from "next/link";
import { Badge, EmptyState, Icon, PageHeader, fmtRelative } from "@/components/ui";
import type { IconName } from "@/components/icons";
import type { TodayItem } from "@/lib/ideas/queries";

const GROUPS: { kind: TodayItem["kind"]; title: string; icon: IconName; empty?: string }[] = [
  { kind: "reply", title: "They wrote back", icon: "mail" },
  { kind: "task", title: "Due", icon: "clock" },
  { kind: "idea", title: "Ideas to review", icon: "target" },
  { kind: "draft", title: "Emails waiting for your decision", icon: "note" },
];

export function Today({ items, greeting }: { items: TodayItem[]; greeting: string }) {
  return (
    <>
      <PageHeader title={greeting} subtitle={items.length ? "What is waiting for you, the most pressing first." : undefined} actions={<Link href="/find" className="btn btn-ghost">Find businesses</Link>} />
      {items.length === 0 ? (
        <EmptyState icon="target" title="Nothing is waiting" description="No replies to answer, nothing due, no ideas to review. Start with a small sample: one search and research on up to five businesses, with the cost shown first." action={<Link href="/find" className="btn btn-primary">Preview a sample</Link>} />
      ) : (
        <div className="space-y-6 max-w-[900px]">
          {GROUPS.map((g) => {
            const rows = items.filter((i) => i.kind === g.kind);
            if (!rows.length) return null;
            return (
              <section key={g.kind} aria-labelledby={`today-${g.kind}`}>
                <h2 id={`today-${g.kind}`} className="flex items-center gap-2 text-sm font-semibold text-ink-muted mb-2">
                  <Icon name={g.icon} className="w-4 h-4" />
                  {g.title}
                  <Badge tone={g.kind === "reply" ? "accent" : "neutral"}>{rows.length}</Badge>
                </h2>
                <ul className="surface divide-y divide-line">
                  {rows.map((r, i) => (
                    <li key={`${r.businessId}-${i}`} className="px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-[240px]">
                        <div className="text-sm text-ink-muted">
                          <span className="font-semibold text-ink">{r.business}</span>
                          {r.where && <span> · {r.where}</span>}
                          {r.at && <span className="text-ink-faint"> · {fmtRelative(r.at)}</span>}
                        </div>
                        <div className="text-[0.97rem] text-ink break-words">{r.title}</div>
                        {r.detail && <div className="text-sm text-ink-muted">{r.detail}</div>}
                      </div>
                      <Link href={r.href} className={`btn ${g.kind === "reply" ? "btn-primary" : "btn-ghost"} btn-sm min-h-[44px] sm:min-h-0`}>
                        {r.action}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
