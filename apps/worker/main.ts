/**
 * The worker: a process of its own that runs the queue, locally and in production alike (`pnpm worker`).
 * It needs the application's database address (DATABASE_URL) for the work itself and its own
 * (WORKER_DATABASE_URL, role radar_worker) for the queue. It serves no HTTP and imports nothing of the web framework.
 */
import { closeDatabase } from "@/db/client";
import { getConfig } from "@/lib/config";
import { assertRuntimeEnv } from "@/lib/runtime-env";
import { WORKER_ID, startGraphileWorker } from "@/lib/jobs/graphile";
import { stopBeating } from "@/lib/jobs/queue";

// First of all: a worker that lacks what it needs says so by name and does not start.
assertRuntimeEnv("worker");
const cfg = getConfig();
console.log(`[worker] ${WORKER_ID} starting (${cfg.appEnv})`);
const runner = await startGraphileWorker();
// Asked to stop (a deploy, Ctrl-C): take no new job, finish the ones in hand, say so and exit with 0.
// The signals are handled here, not by Graphile: left to itself it ends by killing its own process with
// the signal again, so the lines below never ran and a host saw a clean stop as a crash.
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    console.log(`[worker] ${signal}: finishing the jobs in hand`);
    void runner.stop().catch(() => {});
  });
}
await runner.promise;
await stopBeating(WORKER_ID).catch(() => {});
await closeDatabase();
console.log("[worker] stopped");
