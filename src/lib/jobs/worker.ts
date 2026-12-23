/**
 * In-process worker loop. Bounded concurrency, isolated failures, retries
 * with backoff for retryable errors, and a global singleton guard so dev-mode
 * module reloads never start a second loop.
 */
import { ProviderError } from "@/lib/discovery/types";
import { claimNextJob, completeJob, deferJob, failJob, updateJobProgress, type JobRow, type JobType } from "./queue";
import { UnknownJobVersionError, payloadOf } from "./contracts";
import { handleDiscoverSearch, handleGenerateOutreach, handleInvestigateBusiness, markJobTimedOut, NonRetryableError, RetryableError, type ProgressFn } from "./handlers";
import { handleProcessReply, handleSendEmail, handleSyncMailbox } from "./mail-handlers";
import { runInWorkspace } from "@/lib/workspace";
import { log } from "@/lib/log";

const HANDLERS: Record<JobType, (job: JobRow, progress: ProgressFn, signal: AbortSignal) => Promise<void>> = {
  discover_search: handleDiscoverSearch,
  investigate_business: handleInvestigateBusiness,
  generate_outreach: handleGenerateOutreach,
  send_email: handleSendEmail,
  sync_mailbox: handleSyncMailbox,
  process_reply: handleProcessReply,
  check_draft: async (job, progress, signal) => (await import("@/lib/ideas/drafts")).handleCheckDraft(job, progress, signal),
};


/** How long a provider asked us to wait, when its refusal said so (a "Retry-After" header, in seconds or as a date). */
export function retryAfterMsOf(err: unknown): number | null {
  for (let cur: unknown = err, i = 0; cur && i < 4; cur = (cur as { cause?: unknown }).cause, i++) {
    const e = cur as { retryAfterMs?: unknown; headers?: unknown };
    if (typeof e.retryAfterMs === "number" && e.retryAfterMs > 0) return e.retryAfterMs;
    const h = e.headers as { get?: (k: string) => string | null } | Record<string, string> | undefined;
    const raw = h ? (typeof (h as { get?: unknown }).get === "function" ? (h as { get: (k: string) => string | null }).get("retry-after") : (h as Record<string, string>)["retry-after"]) : null;
    if (!raw) continue;
    const seconds = Number(raw);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
    const at = Date.parse(raw);
    if (Number.isFinite(at) && at > Date.now()) return at - Date.now();
  }
  return null;
}

function isRetryable(err: unknown) {
  if (err instanceof NonRetryableError) return false;
  if (err instanceof RetryableError) return true;
  if (err instanceof ProviderError) return err.retryable;
  const msg = err instanceof Error ? err.message : "";
  return /timeout|ECONN|ENOTFOUND|EAI_AGAIN|429|5\d\d|overloaded|rate limit|fetch failed/i.test(msg);
}

/** Runs one claimed job as the workspace it was queued in (the embedded worker, the serverless drain and the scripts all come through here). */
export function runJob(job: JobRow) {
  return runInWorkspace(job.workspaceId, () => runJobHere(job));
}

async function runJobHere(job: JobRow) {
  const handler = HANDLERS[job.type as JobType];
  const progress: ProgressFn = (p) => {
    void updateJobProgress(job.id, p).catch(() => {});
  };
  if (!handler) {
    await failJob(job, `Unknown job type ${job.type}`, false);
    return;
  }
  // The payload against the job's contract, before anything is done with it (contracts.ts).
  try {
    job = { ...job, payload: payloadOf(job.type as JobType, job.payload) };
  } catch (err) {
    const msg = describeError(err);
    // A version from a newer release: left for a worker that knows it. Anything else that does not fit will not fit on a second try either.
    if (err instanceof UnknownJobVersionError) await deferJob(job, msg);
    else await failJob(job, msg, false);
    log.warn("worker", "job not run", { job: job.id, type: job.type, workspace: job.workspaceId }, msg);
    return;
  }
  try {
    const limit = JOB_TIMEOUT_MS[job.type] ?? 10 * 60_000;
    // The timeout aborts the handler's network work through the signal; handlers check it before persisting.
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = handler(job, progress, controller.signal);
    void run.catch(() => {}); // an abandoned run that later rejects must not become an unhandled rejection
    await Promise.race([
      run,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = new JobTimeoutError(`Job exceeded ${Math.round(limit / 60_000)} min and was abandoned`);
          controller.abort(err);
          reject(err);
        }, limit);
      }),
    ]).finally(() => clearTimeout(timer));
    await completeJob(job.id);
  } catch (err) {
    const msg = describeError(err);
    const outcome = await failJob(job, msg, isRetryable(err), retryAfterMsOf(err));
    if (err instanceof JobTimeoutError) await markJobTimedOut(job, msg).catch(() => {});
    // The reason as it is stored on the job (for the operator, in the product) is the whole one; the log line is
    // cleaned: no address, no link with a query, no long text.
    log.warn("worker", "job ended", { job: job.id, type: job.type, workspace: job.workspaceId, attempt: job.attempts, outcome }, msg);
  }
}

/** Upper bound per job type; a hung external call must not hold a worker slot forever. */
export const JOB_TIMEOUT_MS: Record<string, number> = { discover_search: 20 * 60_000, investigate_business: 10 * 60_000, generate_outreach: 6 * 60_000, send_email: 2 * 60_000, sync_mailbox: 5 * 60_000, process_reply: 3 * 60_000, check_draft: 3 * 60_000 };
export class JobTimeoutError extends Error {}

/** Message plus the cause chain (database driver errors hide the real reason in `cause`). */
export function describeError(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 4 && cur; i++) {
    parts.push(cur instanceof Error ? cur.message : String(cur));
    cur = cur instanceof Error ? cur.cause : undefined;
  }
  return parts.filter((p, i) => p && parts.indexOf(p) === i).join(" ← ");
}

/**
 * Runs queued jobs in THIS process until none can be taken. For tests and one-off scripts only: the worker
 * process (apps/worker/main.ts) is what runs the queue. Should both be at work on one database, each job is
 * still run once: whoever takes it first has it.
 */
export async function drainQueue(types: JobType[] = Object.keys(HANDLERS) as JobType[], max = 100) {
  let n = 0;
  while (n < max) {
    const job = await claimNextJob("drain", types);
    if (!job) break;
    n++;
    await runJob(job);
  }
  return n;
}
