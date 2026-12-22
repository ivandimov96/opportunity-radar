/**
 * The built worker, started as production starts it (`node dist/worker/main.mjs`), against a database of its
 * own on the local cluster: it must connect as the worker's role, say it is alive, and stop cleanly when asked.
 * `pnpm worker:smoke` (builds first). The process is given only the settings named here: it inherits no key,
 * no mailbox and no address from this computer's settings file, so it can reach nothing but 127.0.0.1.
 */
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import pg from "pg";
import { LOCAL_APP_ROLE, LOCAL_OWNER_ROLE, LOCAL_WORKER_ROLE, localUrl } from "../src/db/client";
import { migrateEverything } from "../src/db/migrations";

const DB = "radar_smoke";
const root = path.resolve(import.meta.dirname, "..");
const pgLocal = path.join(root, "scripts", "pg-local.sh");
const ownerUrl = localUrl(DB, LOCAL_OWNER_ROLE);
const adminUrl = localUrl(DB, "radar_admin");

function fail(message: string): never {
  console.error(`worker smoke test FAILED: ${message}`);
  process.exit(1);
}

execFileSync(pgLocal, ["start"], { stdio: "ignore" });
execFileSync(pgLocal, ["recreate", DB], { stdio: "ignore" });
await migrateEverything(ownerUrl);

const schemaOwner = new pg.Client({ connectionString: ownerUrl });
await schemaOwner.connect();
for (const [login, group] of [[LOCAL_APP_ROLE, "radar_app"], [LOCAL_WORKER_ROLE, "radar_worker"]])
  await schemaOwner.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${login}') then create role ${login} login nosuperuser nocreatedb nocreaterole nobypassrls in role ${group}; end if; end $$`);
await schemaOwner.end();
// The superuser's view, to look at the worker's heartbeat from outside (the owner is bound by row-level security).
const owner = new pg.Client({ connectionString: adminUrl });
await owner.connect();

const child = spawn(process.execPath, [path.join(root, "dist", "worker", "main.mjs")], {
  cwd: root,
  env: {
    PATH: process.env.PATH ?? "",
    NODE_ENV: "production",
    APP_ENV: "test",
    DATABASE_URL: localUrl(DB, LOCAL_APP_ROLE),
    WORKER_DATABASE_URL: localUrl(DB, LOCAL_WORKER_ROLE),
    AUTH_SECRET: "worker-smoke-secret-not-used-anywhere-else",
    MAIL_PROVIDER: "fake",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (d) => (output += d));
child.stderr.on("data", (d) => (output += d));
const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));

try {
  // Alive: the worker's own row in worker_heartbeats, written through its restricted role.
  const deadline = Date.now() + 20_000;
  let alive = false;
  while (!alive && Date.now() < deadline) {
    if (child.exitCode !== null) fail(`the worker exited with ${child.exitCode} before saying it was alive.\n${output}`);
    alive = (await owner.query("select 1 from worker_heartbeats")).rowCount! > 0;
    if (!alive) await new Promise((r) => setTimeout(r, 250));
  }
  if (!alive) fail(`no heartbeat within 20 seconds.\n${output}`);

  // Asked to stop: it finishes what it holds, removes its heartbeat and exits with 0.
  child.kill("SIGTERM");
  const code = await Promise.race([exited, new Promise<"late">((r) => setTimeout(() => r("late"), 20_000))]);
  if (code === "late") fail(`still running 20 seconds after SIGTERM.\n${output}`);
  if (code !== 0) fail(`exited with ${code} after SIGTERM.\n${output}`);
  if (!output.includes("[worker] stopped")) fail(`exited without saying it stopped.\n${output}`);
  const left = (await owner.query("select 1 from worker_heartbeats")).rowCount!;
  if (left) fail("its heartbeat row is still there after a clean stop.");
  console.log("worker smoke test passed: built worker connected as radar_worker, said it was alive, stopped cleanly on SIGTERM.");
} finally {
  if (child.exitCode === null) child.kill("SIGKILL");
  await owner.end();
  const admin = new pg.Client({ connectionString: localUrl("postgres", "radar_admin") });
  await admin.connect();
  await admin.query(`drop database if exists ${DB} with (force)`);
  await admin.end();
}
