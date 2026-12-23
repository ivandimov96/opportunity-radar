/**
 * Rate limits that hold across processes and instances: the count lives in the database, and one statement
 * both counts a request and says whether it is allowed, so many requests at once cannot all slip past a
 * stale read. A fixed window: the first request opens it, the window ends `window` seconds later.
 *
 * What is limited (an email address, an account, an address on the network) is never stored: the key is an
 * HMAC of it under the product's secret.
 */
import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";

export interface LimitRule {
  /** Seconds. */
  window: number;
  max: number;
}
export interface LimitAnswer {
  allowed: boolean;
  /** Seconds until the window ends, when not allowed. */
  retryAfter: number | null;
}
type Query = (text: string, params: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

const secret = () => process.env.AUTH_SECRET?.trim() || "development-only-secret-not-for-production";
/** The stored key for a limit: its name stays readable (for the operator), who it is about does not. */
export const limitKey = (name: string, subject: string): string => `${name}:${createHmac("sha256", secret()).update(`${name}\n${subject}`).digest("base64url").slice(0, 32)}`;

const CONSUME = `
  insert into rate_limits as r (key, window_start, count) values ($1, now(), 1)
  on conflict (key) do update set
    count = case when r.window_start <= now() - make_interval(secs => $2) then 1 else least(r.count + 1, $3 + 1) end,
    window_start = case when r.window_start <= now() - make_interval(secs => $2) then now() else r.window_start end
  returning count, least(ceil(extract(epoch from (window_start + make_interval(secs => $2) - now())))::int, $2::int) as left`;

/**
 * Counts one request against `key` and says whether it is within the rule. One statement: atomic.
 * `now()` is when each request's own transaction began, so of requests arriving together one may have begun
 * a moment before the one that opened the window: the wait it is told is never longer than the window.
 */
export async function consumeWith(query: Query, key: string, rule: LimitRule): Promise<LimitAnswer> {
  const { rows } = await query(CONSUME, [key, rule.window, rule.max]);
  const allowed = Number(rows[0].count) <= rule.max;
  // Now and then: counters whose window ended long ago are of no use to anyone.
  if (Math.random() < 0.01) await query("delete from rate_limits where window_start < now() - interval '1 day'", []).catch(() => {});
  return { allowed, retryAfter: allowed ? null : Math.max(1, Number(rows[0].left)) };
}

/** Forgets a counter (a successful sign-in clears the failed ones before it). */
export const forgetWith = (query: Query, key: string) => query("delete from rate_limits where key = $1", [key]).then(() => {});

/** Through the application's own connection: for what a signed-in person does. */
const appQuery: Query = async (text, params) => {
  const db = await getDb();
  // The driver's own placeholders, through the scoped pool (the table belongs to no workspace).
  const chunks = text.split(/\$(\d+)/);
  const built = sql.join(chunks.map((c, i) => (i % 2 ? sql`${params[Number(c) - 1]}` : sql.raw(c))));
  return (await db.execute(built)) as unknown as { rows: Record<string, unknown>[] };
};
export const consume = (key: string, rule: LimitRule) => consumeWith(appQuery, key, rule);

/** What a person may do how often, by action. Each is counted per account. */
export const ACTION_LIMITS = {
  search: { window: 60, max: 12 },
  import: { window: 60, max: 6 },
  export: { window: 60, max: 12 },
  subjects: { window: 60, max: 20 },
  inbox: { window: 60, max: 6 },
  mailbox: { window: 600, max: 12 },
  testEmail: { window: 600, max: 6 },
} satisfies Record<string, LimitRule>;
export type LimitedAction = keyof typeof ACTION_LIMITS;

/** Counts one use of an action by an account; a sentence for the person when it is too often, otherwise null. */
export async function tooOften(userId: string, action: LimitedAction): Promise<string | null> {
  const answer = await consume(limitKey(`action.${action}`, userId), ACTION_LIMITS[action]);
  if (answer.allowed) return null;
  const wait = answer.retryAfter ?? ACTION_LIMITS[action].window;
  return `That was done too often in a short time. Try again in ${wait >= 90 ? `${Math.ceil(wait / 60)} minutes` : "a minute"}.`;
}
