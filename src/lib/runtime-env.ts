/**
 * What each of the two processes needs from its settings, checked when it starts (decision D80).
 *
 *   web     the Next.js application: the application's database role, the sign-in's own database role, the
 *           secret that signs sessions, its own public address.
 *   worker  the queue (apps/worker/main.ts): the application's database role for the work itself, its own
 *           role for the queue, and the key that opens the mailboxes it sends from.
 *
 * Development and tests need none of this (the local cluster and development-only defaults stand in), but a
 * value that is given must still be a usable one. Production needs all of it. A problem is reported by the
 * NAME of the setting and what is wrong with it, never by its value.
 *
 * Neither process is ever given the owner's address: migrations are a step of their own (`pnpm db:migrate`).
 */
import { z } from "zod";
import { appEnv } from "@/lib/app-env";

export type Runtime = "web" | "worker";
type Env = Record<string, string | undefined>;

const blankAsMissing = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v);
const postgres = z.string().regex(/^postgres(ql)?:\/\/[^\s]+$/i, "must be a PostgreSQL address (postgres://...)");
const secret = z.string().min(16, "must be at least 16 characters");
const opt = <T extends z.ZodType>(t: T) => z.preprocess(blankAsMissing, t.optional());
const req = <T extends z.ZodType>(t: T) => z.preprocess(blankAsMissing, t);

const shared = {
  DATABASE_URL: postgres,
  AUTH_SECRET: secret,
  MAILBOX_SECRET: secret,
};
const webOnly = {
  // Sign-in connects by a role of its own (radar_auth): the application's role cannot open the account tables.
  AUTH_DATABASE_URL: postgres,
  APP_URL: z.string().regex(/^https:\/\/[^\s/]+(\/[^\s]*)?$/i, "must start with https://").refine((v) => !/localhost|127\.0\.0\.1/i.test(v), "must not point at this computer"),
};
const workerOnly = {
  WORKER_DATABASE_URL: postgres,
  WORKER_CONCURRENCY: z.coerce.number().int("must be a whole number").min(1, "must be 1 or more").max(32, "must be 32 or less"),
};

/** In production every setting of the runtime is required, except the ones that have a sound default. */
const OPTIONAL_IN_PRODUCTION = new Set(["WORKER_CONCURRENCY"]);

function schemaFor(runtime: Runtime, production: boolean) {
  const fields = { ...shared, ...(runtime === "web" ? webOnly : workerOnly) } as Record<string, z.ZodType>;
  return z.object(Object.fromEntries(Object.entries(fields).map(([name, type]) => [name, production && !OPTIONAL_IN_PRODUCTION.has(name) ? req(type) : opt(type)])));
}

/** What is wrong with the settings of a runtime, one line per setting; empty when nothing is. */
export function runtimeEnvProblems(runtime: Runtime, env: Env = process.env): string[] {
  const production = appEnv(env) === "production";
  const parsed = schemaFor(runtime, production).safeParse(env);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const name = String(issue.path[0] ?? "settings");
      const missing = env[name] === undefined || env[name]?.trim() === "";
      problems.push(missing ? `${name} is not set.` : `${name} ${issue.message}.`);
    }
  }
  if (production) {
    // The key to the schema has no business in a process that serves requests or runs jobs.
    if (env.DATABASE_OWNER_URL?.trim()) problems.push("DATABASE_OWNER_URL is set: the owner's address belongs to the migration step only, never to a running process.");
    const [app, worker] = [env.DATABASE_URL?.trim(), env.WORKER_DATABASE_URL?.trim()];
    if (runtime === "worker" && app && worker && app === worker) problems.push("WORKER_DATABASE_URL is the same as DATABASE_URL: the queue has a role of its own (radar_worker).");
    const auth = env.AUTH_DATABASE_URL?.trim();
    if (runtime === "web" && app && auth && app === auth) problems.push("AUTH_DATABASE_URL is the same as DATABASE_URL: sign-in has a role of its own (radar_auth).");
    // The worker signs nobody in: the key to the accounts has no business there.
    if (runtime === "worker" && auth) problems.push("AUTH_DATABASE_URL is set: the sign-in's address belongs to the web application only.");
  }
  if (production) {
    for (const name of ["DATABASE_URL", "WORKER_DATABASE_URL", "AUTH_DATABASE_URL"]) {
      const why = connectionProblem(name, env[name]?.trim());
      if (why) problems.push(why);
    }
  }
  return [...new Set(problems)];
}

/**
 * A hosted database is reached over an encrypted connection whose certificate is checked, and the worker
 * over a direct one: the queue listens for wake-ups, which a connection pooler in between does not pass on.
 * (The web application's two addresses may go through a pooler: every statement is a short transaction.)
 */
function connectionProblem(name: string, value: string | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null; // not an address at all: said already, by the shape check
  }
  const mode = (url.searchParams.get("sslmode") ?? "").toLowerCase();
  if (!["require", "verify-ca", "verify-full"].includes(mode)) return `${name} must ask for an encrypted connection: end it with ?sslmode=verify-full.`;
  // In "libpq-compatible" reading, "require" encrypts without checking who answers.
  if (mode === "require" && (url.searchParams.get("uselibpqcompat") ?? "").toLowerCase() === "true") return `${name} asks for encryption without checking the server's certificate: use sslmode=verify-full.`;
  if (name === "WORKER_DATABASE_URL" && /-pooler\.|[?&]pgbouncer=true/i.test(value)) return "WORKER_DATABASE_URL goes through a connection pooler: the worker needs the direct address (the queue listens for wake-ups).";
  return null;
}

/** Stops a process whose settings are not what its runtime needs. Called first thing by the worker. */
export function assertRuntimeEnv(runtime: Runtime, env: Env = process.env): void {
  const problems = runtimeEnvProblems(runtime, env);
  if (problems.length) throw new Error(`The ${runtime} cannot start with these settings:\n${problems.map((p) => `- ${p}`).join("\n")}`);
}
