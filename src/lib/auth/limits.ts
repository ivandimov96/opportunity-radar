/**
 * How often sign-in may be tried, counted in the database so that it holds across processes and instances
 * (src/lib/rate-limit.ts). Counted through the sign-in's own connection: a visitor has no workspace.
 * Two counts for a guess at a password: per address (someone trying many passwords on one account) and per
 * network address (someone trying one password on many accounts).
 */
import { consumeWith, forgetWith, limitKey, type LimitAnswer, type LimitRule } from "@/lib/rate-limit";
import { authPool } from "./db";

const query = (text: string, params: unknown[]) => authPool().query(text, params);

export const SIGN_IN_LIMITS = {
  login: { window: 600, max: 8 },
  signup: { window: 600, max: 8 },
  reset: { window: 600, max: 8 },
  verify: { window: 600, max: 8 },
  password: { window: 600, max: 8 },
  /** Every sign-in, sign-up and reset request from one network address, whatever account it names. */
  network: { window: 600, max: 40 },
} satisfies Record<string, LimitRule>;
export type SignInLimit = keyof typeof SIGN_IN_LIMITS;

/** Counts one try; true when it is one too many. */
export async function tooMany(kind: SignInLimit, subject: string): Promise<boolean> {
  if (!subject) return false;
  return !(await consumeWith(query, limitKey(`auth.${kind}`, subject), SIGN_IN_LIMITS[kind])).allowed;
}

/** A sign-in that worked clears the failed tries before it. */
export const forgetTries = (kind: SignInLimit, subject: string) => forgetWith(query, limitKey(`auth.${kind}`, subject)).catch(() => {});

/** Better Auth's own limiter (its HTTP endpoints), on the same shared count. */
export const betterAuthLimitStorage = { consume: (key: string, rule: LimitRule): Promise<LimitAnswer> => consumeWith(query, limitKey("auth.api", key), rule) };

/** The network address a request came from, as the host's proxy reports it; empty when it does not say. */
export function networkAddressOf(headers: Headers): string {
  return (headers.get("x-forwarded-for") ?? headers.get("x-real-ip") ?? "").split(",")[0].trim().slice(0, 64);
}
