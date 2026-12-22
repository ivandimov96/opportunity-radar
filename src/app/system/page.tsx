import { listUnresolved } from "@/lib/spend/ledger";
import { resolveSpendAction } from "@/app/actions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { workspaceId } from "@/lib/workspace";
import { FIRST_WORKSPACE_ID } from "@/db/schema";
import { PROVIDER_LABEL } from "@/lib/discovery";
import { recentJobs, sourceHealth } from "@/lib/queries";
import { jobCounts } from "@/lib/jobs/queue";
import { queueHealth, workerStatus } from "@/lib/jobs/queue";
import { creditUsage, firecrawlInFlight } from "@/lib/research/firecrawl";
import { creditsUsedThisMonth } from "@/lib/research/stored";
import { getConfig, integrationStatus } from "@/lib/config";
import { APP_ENV_LABEL } from "@/lib/app-env";
import { Badge, Card, PageHeader, StatusPill, fmtRelative } from "@/components/ui";
import { TableEmpty } from "@/components/table";
import { AutoRefresh } from "@/components/auto-refresh";
import { cancelJobAction, retryJobAction } from "@/app/actions";

const fmtSec = (ms?: number | null) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);

export default async function SystemPage() {
  // The product's own workspace only: jobs, providers and credits are not a customer's business.
  if ((await workspaceId()) !== FIRST_WORKSPACE_ID) notFound();
  const cfg = getConfig();
  const [jobsRows, counts, health, usage, account] = await Promise.all([recentJobs(60), jobCounts(), sourceHealth(), creditsUsedThisMonth(), creditUsage()]);
  const worker = await workerStatus();
  const queue = await queueHealth();
  const waited = queue.oldestWaitingSeconds;
  const waitedText = waited < 90 ? `${waited} s` : waited < 5400 ? `${Math.round(waited / 60)} min` : `${Math.round(waited / 3600)} h`;
  const unresolved = await listUnresolved();
  const integ = integrationStatus();
  const active = jobsRows.some((j) => j.status === "running" || j.status === "queued");
  const byStatus = (st: string) => counts.filter((c) => c.status === st).reduce((a, c) => a + c.n, 0);
  return (
    <>
      <PageHeader
        title="System"
        subtitle="Background jobs, worker status and how each discovery source has been behaving. Configuration lives under Settings."
        actions={<AutoRefresh active={active} label="Jobs running" />}
      />
      <div className="grid md:grid-cols-4 gap-3 mb-5">
        {[
          { k: "Worker", v: worker.running ? `running · ${worker.active} active` : "not running", tone: worker.running ? "ok" : "warn" },
          { k: "Queued", v: String(byStatus("queued")), tone: "neutral" },
          { k: "Running", v: String(byStatus("running")), tone: "accent" },
          { k: "Failed", v: String(byStatus("failed")), tone: byStatus("failed") ? "bad" : "neutral" },
        ].map((x) => (
          <div key={x.k} className="surface p-4">
            <div className="text-xs text-ink-muted">{x.k}</div>
            <div className="text-lg font-semibold mt-1 flex items-center gap-2">
              <Badge tone={x.tone as "ok"} dot>
                {x.v}
              </Badge>
            </div>
          </div>
        ))}
      </div>

      <div className="grid xl:grid-cols-[1fr_380px] gap-5 items-start">
        {unresolved.length > 0 && (
          <Card title="Costs to decide" description="A paid request went out and no answer came back, so nobody knows whether it was charged. Its highest possible cost stays set aside against the budget until you say which it was. Your provider's own usage page shows it.">
            <ul className="divide-y divide-line">
              {unresolved.map((u) => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">
                      {u.kind === "ai" ? `AI call, up to $${(u.reserved / 1_000_000).toFixed(3)}` : `${u.kind === "search" ? "Search" : "Website reading"}, up to ${u.reserved} credit${u.reserved === 1 ? "" : "s"}`}
                      <span className="font-normal text-ink-muted"> · {u.provider}{u.model ? ` · ${u.model}` : ""} · {u.createdAt.slice(0, 16).replace("T", " ")} UTC</span>
                    </div>
                    {u.note && <div className="text-xs text-ink-muted break-words">{u.note}</div>}
                  </div>
                  <form action={resolveSpendAction} className="flex items-center gap-2">
                    <input type="hidden" name="id" value={u.id} />
                    <button className="btn btn-sm" name="outcome" value="charged">
                      It was charged
                    </button>
                    <button className="btn btn-sm" name="outcome" value="not_charged">
                      It was not charged
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </Card>
        )}
        <Card title="Queue" description="Over every workspace. A job that has been due for minutes means the worker is down or has too little room; a kind of job that fails or needs several tries points at its provider." className="mb-5">
          <dl className="grid sm:grid-cols-4 gap-3 text-sm" data-queue-health>
            {[
              { k: "Due and not started", v: String(queue.waiting) },
              { k: "Oldest has waited", v: queue.waiting ? waitedText : "nothing waits" },
              { k: "Waiting for another try", v: String(queue.backingOff) },
              { k: "Running", v: String(queue.running) },
            ].map((x) => (
              <div key={x.k}>
                <dt className="text-xs text-ink-muted">{x.k}</dt>
                <dd className="font-semibold mt-0.5">{x.v}</dd>
              </div>
            ))}
          </dl>
          {queue.lastDay.length > 0 && (
            <table className="w-full text-sm mt-4">
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="font-medium py-1">Last 24 hours</th>
                  <th className="font-medium py-1">Finished</th>
                  <th className="font-medium py-1">Failed</th>
                  <th className="font-medium py-1">Needed more than one try</th>
                </tr>
              </thead>
              <tbody>
                {queue.lastDay.map((r) => (
                  <tr key={r.type} className="border-t border-line">
                    <td className="py-1.5">{r.type.replace(/_/g, " ")}</td>
                    <td className="py-1.5">{r.finished}</td>
                    <td className="py-1.5">{r.failed ? `${r.failed} (${Math.round((r.failed / r.finished) * 100)}%)` : "0"}</td>
                    <td className="py-1.5">{r.retried}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        <Card title="Recent jobs" description="Newest first. Failed jobs can be retried; queued ones canceled. A hung job is abandoned after its time limit and shows why." padded={false}>
          {jobsRows.length === 0 ? (
            <TableEmpty icon="bolt" title="No jobs yet" description="Jobs appear when you run a search or investigate a business." />
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Attempts</th>
                    <th>Timing</th>
                    <th>Outcome</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {jobsRows.map((j) => {
                    const dur = j.startedAt ? (new Date(j.finishedAt ?? Date.now()).getTime() - new Date(j.startedAt).getTime()) : null;
                    return (
                      <tr key={j.id}>
                        <td>
                          <div className="text-sm">{j.type.replace(/_/g, " ")}</div>
                          {j.subject ? (
                            <Link href={j.subject.href} className="text-xs text-ink-muted truncate block max-w-[240px]">
                              {j.subject.label}
                            </Link>
                          ) : (
                            <div className="text-xs text-ink-faint">{j.id.slice(0, 8)}</div>
                          )}
                        </td>
                        <td>
                          <StatusPill status={j.status} />
                          {j.status === "running" && j.progress?.message && <div className="text-xs text-ink-faint mt-0.5 max-w-[200px] truncate">{j.progress.message}</div>}
                        </td>
                        <td className="text-xs tabular-nums">
                          {j.attempts} / {j.maxAttempts}
                        </td>
                        <td className="text-xs text-ink-muted whitespace-nowrap">
                          <div>{fmtRelative(j.createdAt)}</div>
                          {dur != null && <div className="text-ink-faint">{fmtSec(dur)}</div>}
                        </td>
                        <td className="max-w-[360px]">
                          {j.error ? <div className={`text-xs ${j.status === "failed" ? "text-bad" : "text-ink-muted"} line-clamp-2`} title={j.error}>{j.error}</div> : <span className="text-xs text-ink-faint">{j.status === "done" ? "ok" : ""}</span>}
                        </td>
                        <td className="whitespace-nowrap">
                          {j.status === "failed" && (
                            <form action={retryJobAction}>
                              <input type="hidden" name="jobId" value={j.id} />
                              <button className="btn btn-sm btn-ghost">Retry</button>
                            </form>
                          )}
                          {j.status === "queued" && (
                            <form action={cancelJobAction}>
                              <input type="hidden" name="jobId" value={j.id} />
                              <button className="btn btn-sm btn-ghost">Cancel</button>
                            </form>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="space-y-4">
          <Card title="Environment" description={cfg.appEnv === "production" ? "The live product: real customers, real email." : "Not the live product: its own database, keys and mailbox."}>
            <div className="flex items-center gap-2 text-sm">
              <Badge tone={cfg.appEnv === "production" ? "ok" : "warn"} dot>
                {APP_ENV_LABEL[cfg.appEnv]}
              </Badge>
              <span className="text-ink-muted truncate">{cfg.databaseHosted ? "hosted PostgreSQL database" : "PostgreSQL on this computer"}</span>
            </div>
            {cfg.envWarnings.length > 0 ? (
              <ul className="mt-3 space-y-2 text-xs text-ink-muted leading-relaxed">
                {cfg.envWarnings.map((w) => (
                  <li key={w} className="flex gap-2">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-warn shrink-0" aria-hidden />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-xs text-ink-muted">The settings fit this environment.</p>
            )}
          </Card>
          <Card title="Website research (Firecrawl)" description={integ.websiteResearch.status === "live" ? `Budget ${cfg.FIRECRAWL_MONTHLY_CREDIT_BUDGET} credits per month · ${cfg.FIRECRAWL_CONCURRENCY} in flight · ${cfg.FIRECRAWL_RPM} requests/min · stored pages reused ${cfg.RESEARCH_STALE_DAYS} days` : "Not configured: set FIRECRAWL_API_KEY. Stored pages can still be re-analyzed."}>
            <div className="grid grid-cols-2 gap-3 text-sm">
              {[
                { k: "Credits used this month", v: `${usage.credits} / ${cfg.FIRECRAWL_MONTHLY_CREDIT_BUDGET}` },
                { k: "Investigations that spent credits", v: String(usage.investigations) },
                { k: "Remaining on the account", v: account ? `${account.remainingCredits}${account.planCredits ? ` of ${account.planCredits}` : ""}` : integ.websiteResearch.status === "live" ? "unavailable" : "needs key" },
                { k: "Requests in flight", v: String(firecrawlInFlight()) },
              ].map((x) => (
                <div key={x.k}>
                  <div className="text-xs text-ink-muted">{x.k}</div>
                  <div className="font-semibold tabular-nums">{x.v}</div>
                </div>
              ))}
            </div>
          </Card>
          <Card title="Source health" description="Over the last 40 searches.">
            {health.length === 0 ? (
              <p className="text-xs text-ink-faint">No searches yet.</p>
            ) : (
              <ul className="divide-y divide-line text-sm">
                {health.map((h) => (
                  <li key={h.key} className="py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{PROVIDER_LABEL[h.key] ?? h.key}</span>
                      <Badge tone={h.failures === 0 ? "ok" : h.failures < h.runs ? "warn" : "bad"} dot>
                        {h.runs - h.failures}/{h.runs} ok
                      </Badge>
                    </div>
                    <div className="text-xs text-ink-muted mt-0.5">
                      {h.found} candidates · avg {fmtSec(h.avgMs)} · last {fmtRelative(h.lastAt)}
                    </div>
                    {h.lastError && <div className="text-xs text-bad mt-0.5 line-clamp-2">{h.lastError}</div>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Capabilities">
            <ul className="text-xs space-y-1.5">
              {Object.values(integ)
                .filter((i) => ["Website research", "Model provider", "Overture", "OpenStreetMap", "Web search", "Off-site footprint"].some((k) => i.label.startsWith(k)))
                .map((i) => (
                  <li key={i.label} className="flex items-start gap-2">
                    <Badge tone={i.status === "live" ? "ok" : i.status === "missing_credentials" ? "warn" : "neutral"} dot className="shrink-0 mt-0.5">
                      {i.status === "live" ? "live" : i.status === "missing_credentials" ? "needs key" : "off"}
                    </Badge>
                    <span className="text-ink-muted">{i.label}</span>
                  </li>
                ))}
            </ul>
            <Link href="/settings" className="text-xs mt-3 inline-block">
              All integrations and limits →
            </Link>
          </Card>
        </div>
      </div>
    </>
  );
}
