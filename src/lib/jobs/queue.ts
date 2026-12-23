/**
 * The job queue's own table (PostgreSQL). Claiming is one atomic UPDATE so two workers
 * never take the same job; a lockedBy column plus stale-lock recovery handles
 * crashed processes.
 */
import { runAsSystem } from "@/db/scope";
import os from "node:os";
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { getDb, firstRow, batch } from "@/db/client";
import { getConfig } from "@/lib/config";
import { jobs, workerHeartbeats } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";
import { payloadFor } from "./contracts";
import { workspaceId } from "@/lib/workspace";

export type JobType = "discover_search" | "investigate_business" | "generate_outreach" | "send_email" | "sync_mailbox" | "process_reply" | "check_draft";
export type JobRow = typeof jobs.$inferSelect;

/**
 * Asks the worker to run a job that is queued (again): after a retry was decided, a stale job was recovered,
 * or the operator pressed "Retry". A new job needs no call: enqueueJob announces it in its own transaction.
 */
export async function wakeJob(id: string): Promise<void> {
  const db = await getDb();
  await db.execute(sql`select public.radar_enqueue(${id})`);
}

export async function enqueueJob(type: JobType, payload: Record<string, unknown>, opts: { idempotencyKey?: string; maxAttempts?: number; delayMs?: number } = {}): Promise<{ id: string; created: boolean }> {
  const db = await getDb();
  if (opts.idempotencyKey) {
    const existing = await db.select({ id: jobs.id, status: jobs.status }).from(jobs).where(eq(jobs.idempotencyKey, opts.idempotencyKey)).then(firstRow);
    if (existing && (existing.status === "queued" || existing.status === "running")) return { id: existing.id, created: false };
    if (existing) await db.delete(jobs).where(eq(jobs.id, existing.id)); // allow re-run after completion/failure
  }
  const id = newId();
  const scheduledAt = new Date(Date.now() + (opts.delayMs ?? 0)).toISOString();
  // The job remembers who asked for it: the worker has no signed-in user and runs the handler as this workspace.
  // The payload is checked against the job's contract and stamped with its version (contracts.ts).
  const row = { id, workspaceId: await workspaceId(), type, payload: payloadFor(type, payload), idempotencyKey: opts.idempotencyKey ?? null, maxAttempts: opts.maxAttempts ?? 3, scheduledAt };
  // Stored and scheduled together or not at all: a job the worker never hears of would wait forever.
  await batch((tx) => [tx.insert(jobs).values(row), tx.execute(sql`select public.radar_enqueue(${id})`)]);
  return { id, created: true };
}

/** Claims the next runnable job in ONE atomic statement (no transaction; see src/db/client.ts). */
async function claimNextJobHere(workerId: string, types: JobType[]): Promise<JobRow | null> {
  const db = await getDb();
  const now = nowIso();
  const next = db
    .select({ id: jobs.id })
    .from(jobs)
    .where(and(eq(jobs.status, "queued"), inArray(jobs.type, types), lte(jobs.scheduledAt, now)))
    .orderBy(asc(jobs.scheduledAt), asc(jobs.createdAt))
    .limit(1);
  const row = await db
    .update(jobs)
    .set({ status: "running", lockedBy: workerId, startedAt: now, attempts: sql`${jobs.attempts} + 1` })
    .where(and(inArray(jobs.id, next), eq(jobs.status, "queued")))
    .returning()
    .then(firstRow);
  return row ?? null;
}


async function updateJobProgressHere(id: string, progress: { message?: string; done?: number; total?: number }) {
  const db = await getDb();
  await db.update(jobs).set({ progress }).where(eq(jobs.id, id));
}

async function completeJobHere(id: string) {
  const db = await getDb();
  await db.update(jobs).set({ status: "done", finishedAt: nowIso(), lockedBy: null, error: null }).where(eq(jobs.id, id));
}

/**
 * How long until the next try: what the provider asked for ("Retry-After"), otherwise doubling from ten
 * seconds up to five minutes. Spread by up to a quarter either way, so that jobs which failed together (a
 * provider that was down) do not all come back at the same instant.
 */
export function retryDelayMs(attempts: number, retryAfterMs?: number | null, random: () => number = Math.random): number {
  const base = retryAfterMs && retryAfterMs > 0 ? Math.min(retryAfterMs, 15 * 60_000) : Math.min(5 * 60_000, 10_000 * 2 ** Math.max(0, attempts - 1));
  const spread = retryAfterMs && retryAfterMs > 0 ? 1 + random() * 0.25 : 0.75 + random() * 0.5;
  return Math.round(base * spread);
}

/**
 * A job this worker cannot read (a version of its contract from a newer release, during a deploy) goes back
 * to the queue untouched, for a worker that can: the try is not counted against it.
 */
async function deferJobHere(job: JobRow, reason: string, delayMs = 60_000): Promise<void> {
  const db = await getDb();
  await db
    .update(jobs)
    .set({ status: "queued", lockedBy: null, error: reason, attempts: sql`greatest(${jobs.attempts} - 1, 0)`, scheduledAt: new Date(Date.now() + delayMs).toISOString() })
    .where(eq(jobs.id, job.id));
  await wakeJob(job.id);
}

async function failJobHere(job: JobRow, error: string, retryable: boolean, retryAfterMs?: number | null): Promise<"requeued" | "failed"> {
  const db = await getDb();
  if (retryable && job.attempts < job.maxAttempts) {
    const backoffMs = retryDelayMs(job.attempts, retryAfterMs);
    await db
      .update(jobs)
      .set({ status: "queued", lockedBy: null, error, scheduledAt: new Date(Date.now() + backoffMs).toISOString() })
      .where(eq(jobs.id, job.id));
    await wakeJob(job.id);
    return "requeued";
  }
  await db.update(jobs).set({ status: "failed", finishedAt: nowIso(), lockedBy: null, error }).where(eq(jobs.id, job.id));
  return "failed";
}

/**
 * Jobs left "running" by a crashed worker are requeued: immediately when the lock
 * belongs to a worker process that no longer exists on this machine (restarts),
 * otherwise after a grace period.
 */
async function recoverStaleJobsHere(staleMs = 15 * 60_000): Promise<number> {
  const db = await getDb();
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  const stale = await db.update(jobs).set({ status: "queued", lockedBy: null, error: "Recovered from stale lock" }).where(and(eq(jobs.status, "running"), lt(jobs.startedAt, cutoff))).returning({ id: jobs.id });
  for (const j of stale) await wakeJob(j.id);
  let recovered = stale.length;
  if (!getConfig().serverless) {
    const running = await db.select({ id: jobs.id, lockedBy: jobs.lockedBy }).from(jobs).where(eq(jobs.status, "running"));
    for (const j of running) {
      const m = /^worker-(\d+)-[a-z0-9]+@(.+)$/.exec(j.lockedBy ?? "");
      if (!m || m[2] !== os.hostname()) continue; // another machine's worker (shared database): only the time cutoff applies
      const pid = Number(m[1]);
      if (!pid || pid === process.pid || processAlive(pid)) continue;
      await db.update(jobs).set({ status: "queued", lockedBy: null, error: `Recovered: worker process ${pid} is gone` }).where(and(eq(jobs.id, j.id), eq(jobs.status, "running")));
      await wakeJob(j.id);
      recovered++;
    }
  }
  return recovered;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Jobs by status and type: the acting workspace's own, or the whole queue for the system's own callers (the drain endpoint). */
export function jobCounts(scope: "workspace" | "all" = "workspace") {
  return scope === "all" ? runAsSystem(() => jobCountsHere("all")) : jobCountsHere("workspace");
}
async function jobCountsHere(scope: "workspace" | "all") {
  const db = await getDb();
  return db.select({ status: jobs.status, type: jobs.type, n: sql<number>`count(*)` }).from(jobs).where(scope === "all" ? undefined : eq(jobs.workspaceId, await workspaceId())).groupBy(jobs.status, jobs.type);
}

/** A job of the acting workspace; another workspace's job is "not found". */
export async function getJob(id: string) {
  const db = await getDb();
  return (await db.select().from(jobs).where(and(eq(jobs.id, id), eq(jobs.workspaceId, await workspaceId()))).then(firstRow)) ?? null;
}

export async function cancelQueuedJob(id: string) {
  const db = await getDb();
  const res = await db.update(jobs).set({ status: "cancelled", finishedAt: nowIso() }).where(and(eq(jobs.id, id), eq(jobs.workspaceId, await workspaceId()), eq(jobs.status, "queued")));
  return (res.rowCount ?? 0) > 0;
}

/**
 * Takes one named job for a worker: queued and due becomes running, in one statement, so two workers told of
 * the same job cannot both run it. Null when it is not there to take (done already, cancelled, not due, or
 * taken by the other).
 */
async function claimJobHere(id: string, workerId: string): Promise<JobRow | null> {
  const db = await getDb();
  const now = nowIso();
  const row = await db
    .update(jobs)
    .set({ status: "running", lockedBy: workerId, startedAt: now, attempts: sql`${jobs.attempts} + 1` })
    .where(and(eq(jobs.id, id), eq(jobs.status, "queued"), lte(jobs.scheduledAt, now)))
    .returning()
    .then(firstRow);
  return row ?? null;
}
export function claimJob(id: string, workerId: string): Promise<JobRow | null> {
  return runAsSystem(() => claimJobHere(id, workerId));
}

// ---------------------------------------------------------------------------------------------------------
// The queue belongs to the product, not to a workspace: a worker claims the next job whoever queued it, and
// reports on it by its id. These run in the system scope, which opens the jobs table and nothing else of a
// customer's (see radar_system() in the migrations). The job itself then runs as its own workspace.
export function claimNextJob(workerId: string, types: JobType[]): Promise<JobRow | null> {
  return runAsSystem(() => claimNextJobHere(workerId, types));
}
export function updateJobProgress(id: string, progress: { message?: string; done?: number; total?: number }) {
  return runAsSystem(() => updateJobProgressHere(id, progress));
}
export function completeJob(id: string) {
  return runAsSystem(() => completeJobHere(id));
}
export function failJob(job: JobRow, error: string, retryable: boolean, retryAfterMs?: number | null): Promise<"requeued" | "failed"> {
  return runAsSystem(() => failJobHere(job, error, retryable, retryAfterMs));
}
export function deferJob(job: JobRow, reason: string, delayMs?: number): Promise<void> {
  return runAsSystem(() => deferJobHere(job, reason, delayMs));
}
export function recoverStaleJobs(staleMs = 15 * 60_000): Promise<number> {
  return runAsSystem(() => recoverStaleJobsHere(staleMs));
}

// ---------------------------------------------------------------------------------------------------------
// Is anybody running the queue? The worker says so itself, every few seconds.
export const HEARTBEAT_EVERY_MS = 20_000;
/** A worker not heard from for this long is taken to be gone. */
export const HEARTBEAT_STALE_MS = 90_000;

export async function beat(workerId: string, startedAt: string): Promise<void> {
  const db = await getDb();
  const now = nowIso();
  await db.insert(workerHeartbeats).values({ id: workerId, startedAt, seenAt: now }).onConflictDoUpdate({ target: workerHeartbeats.id, set: { seenAt: now } });
  // The rows of workers long gone are of no use to anyone.
  await db.delete(workerHeartbeats).where(lt(workerHeartbeats.seenAt, new Date(Date.now() - 24 * 3_600_000).toISOString()));
}
export async function stopBeating(workerId: string): Promise<void> {
  const db = await getDb();
  await db.delete(workerHeartbeats).where(eq(workerHeartbeats.id, workerId));
}

/** Whether a worker is alive, how many there are, and how many jobs are in hand across the product. */
export async function workerStatus(): Promise<{ running: boolean; workers: number; active: number; lastSeen: string | null }> {
  const db = await getDb();
  const alive = await db.select({ seenAt: workerHeartbeats.seenAt }).from(workerHeartbeats).where(gte(workerHeartbeats.seenAt, new Date(Date.now() - HEARTBEAT_STALE_MS).toISOString())).orderBy(desc(workerHeartbeats.seenAt));
  const active = await runAsSystem(async () => Number((await db.select({ n: sql<number>`count(*)` }).from(jobs).where(eq(jobs.status, "running")).then(firstRow))?.n ?? 0));
  return { running: alive.length > 0, workers: alive.length, active, lastSeen: alive[0]?.seenAt ?? null };
}

export interface QueueHealth {
  /** Jobs that could run now and have not started. */
  waiting: number;
  /** How long the oldest of them has been due, in seconds; 0 when none waits. The first sign of a worker that is down or too small. */
  oldestWaitingSeconds: number;
  /** Jobs put back after a failure that may pass, waiting for their next try. */
  backingOff: number;
  running: number;
  /** In the last 24 hours, by kind of job: how many ended, how many of those failed, and how many needed more than one try. */
  lastDay: { type: string; finished: number; failed: number; retried: number }[];
}

/** The queue over every workspace, in figures (the System page). Counts only: no payload, no error text. */
export function queueHealth(): Promise<QueueHealth> {
  return runAsSystem(async () => {
    const db = await getDb();
    const now = (await db.execute<{ waiting: number; oldest: number | null; backing_off: number; running: number }>(sql`
      select count(*) filter (where status = 'queued' and scheduled_at <= now()) as waiting,
             extract(epoch from now() - min(scheduled_at) filter (where status = 'queued' and scheduled_at <= now())) as oldest,
             count(*) filter (where status = 'queued' and scheduled_at > now() and error is not null) as backing_off,
             count(*) filter (where status = 'running') as running
        from jobs`)).rows[0];
    const day = (await db.execute<{ type: string; finished: number; failed: number; retried: number }>(sql`
      select type, count(*) as finished, count(*) filter (where status = 'failed') as failed, count(*) filter (where attempts > 1) as retried
        from jobs where status in ('done', 'failed') and finished_at > now() - interval '24 hours'
       group by type order by type`)).rows;
    return {
      waiting: Number(now.waiting),
      oldestWaitingSeconds: Math.max(0, Math.round(Number(now.oldest ?? 0))),
      backingOff: Number(now.backing_off),
      running: Number(now.running),
      lastDay: day.map((r) => ({ type: r.type, finished: Number(r.finished), failed: Number(r.failed), retried: Number(r.retried) })),
    };
  });
}
