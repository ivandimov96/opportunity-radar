/**
 * The worker's side of the queue: Graphile Worker runs one task, "run_job", for each job the application
 * stored (see radar_enqueue in drizzle/pg/0002_queue.sql), and one tick a minute for the scheduler.
 *
 * Only the worker process loads this file (apps/worker/main.ts, and the tests): the web application never
 * imports graphile-worker and has no rights on its tables.
 *
 * A task may run more than once (a worker dies, a wake-up is repeated): nothing here trusts "it was
 * scheduled, so it must run". The job's own row decides: claimJob turns queued into running in one
 * statement, and whoever loses that race does nothing.
 */
import os from "node:os";
import { run, runOnce, type Runner, type TaskList } from "graphile-worker";
import { LOCAL_WORKER_ROLE, localUrl } from "@/db/client";
import { FIRST_WORKSPACE_ID } from "@/db/schema";
import { runInWorkspace } from "@/lib/workspace";
import { HEARTBEAT_EVERY_MS, beat, claimJob, recoverStaleJobs, stopBeating } from "./queue";
import { runScheduler } from "./scheduler";
import { runJob } from "./worker";

/** Same shape as the old loop's id, so a job left running by a worker that died on this machine is recognised and requeued. */
export const WORKER_ID = `worker-${process.pid}-${Math.random().toString(36).slice(2, 8)}@${os.hostname()}`;

/** The worker's own address: the role that may run the queue. Never the owner's, never the web application's. */
export function workerDatabaseUrl(): string {
  const url = process.env.WORKER_DATABASE_URL?.trim();
  if (url) return url;
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test") throw new Error("WORKER_DATABASE_URL is not set. The worker needs the address of its own database role (radar_worker).");
  return localUrl("radar_dev", LOCAL_WORKER_ROLE);
}

export const taskList: TaskList = {
  /** One stored job. The payload carries its id and nothing else: no credentials, no page text, no message. */
  run_job: async (payload) => {
    const id = String((payload as { jobId?: unknown } | null)?.jobId ?? "");
    if (!id) return;
    const job = await claimJob(id, WORKER_ID);
    if (!job) return; // done already, cancelled, not due yet, or another worker has it
    await runJob(job); // records the outcome on the job's row itself; a retry is scheduled from there
  },
  /** Once a minute: jobs a dead worker left behind, then what each workspace is due (inbox, follow-ups, research, sending). */
  scheduler_tick: async () => {
    await recoverStaleJobs();
    await runInWorkspace(FIRST_WORKSPACE_ID, () => runScheduler());
  },
};

/** "?max=1": a tick missed while the worker was down is not replayed; "jobKey": two workers never tick at once. */
export const CRONTAB = "* * * * * scheduler_tick ?max=1&jobKey=scheduler_tick";

/** Starts the worker and keeps it running until `runner.stop()`, which lets the jobs in hand finish. Signals are the caller's to handle (apps/worker/main.ts). */
export async function startGraphileWorker(opts: { connectionString?: string; concurrency?: number } = {}): Promise<Runner> {
  const runner = await run({ connectionString: opts.connectionString ?? workerDatabaseUrl(), concurrency: opts.concurrency ?? Number(process.env.WORKER_CONCURRENCY ?? 4), taskList, crontab: CRONTAB, pollInterval: 2000, noHandleSignals: true });
  // "I am here": what the System page reads. A beat that fails is tried again at the next one.
  const startedAt = new Date().toISOString();
  const say = () => void beat(WORKER_ID, startedAt).catch((err) => console.warn("[worker] heartbeat failed:", err instanceof Error ? err.message : err));
  say();
  const timer = setInterval(say, HEARTBEAT_EVERY_MS);
  void runner.promise.finally(() => {
    clearInterval(timer);
    return stopBeating(WORKER_ID).catch(() => {});
  }).catch(() => {});
  return runner;
}

/** Runs what is due now and returns (tests, and a one-off catch-up). */
export async function runGraphileOnce(connectionString = workerDatabaseUrl()): Promise<void> {
  await runOnce({ connectionString, taskList });
}
