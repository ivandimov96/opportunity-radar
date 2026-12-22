/**
 * What the product writes to its operational log (the migration brief, Phase 8): events and reasons, never
 * the content they are about. Whatever is passed in is cleaned first: an email address, a secret, a token, a
 * link with something in its query, a long run of text from a page or a message. Used for everything the
 * worker and the scheduler print about a job; a line carries the job's id, so that one piece of work can be
 * followed through the log without knowing whose it is.
 */
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_WITH_QUERY = /\bhttps?:\/\/[^\s"'<>?#]+[?#][^\s"'<>]*/gi;
const CONNECTION = /\b(postgres(?:ql)?|redis|amqp|smtps?|imaps?):\/\/[^\s"'<>]+/gi;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE = /\b(password|passwd|secret|token|api[_-]?key|authorization|cookie|refresh_token|access_token|client_secret)\b(["']?\s*[:=]\s*["']?)([^\s"',;&]+)/gi;
const LONG_TOKEN = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g;
const SEALED = /\bv[12]\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){3,4}\b/g;
export const MAX_LOG_CHARS = 400;

/** A text with everything personal or secret taken out, cut to a length no page or message fits in. */
export function redact(input: unknown): string {
  const text = input instanceof Error ? input.message : typeof input === "string" ? input : (() => {
    try {
      return JSON.stringify(input) ?? String(input);
    } catch {
      return String(input);
    }
  })();
  const cleaned = text
    .replace(CONNECTION, "$1://[address]")
    .replace(URL_WITH_QUERY, (m) => `${m.split(/[?#]/)[0]}?[removed]`)
    .replace(EMAIL, "[email]")
    .replace(BEARER, "$1 [removed]")
    .replace(KEY_VALUE, "$1$2[removed]")
    .replace(SEALED, "[sealed]")
    .replace(LONG_TOKEN, "[token]")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > MAX_LOG_CHARS ? `${cleaned.slice(0, MAX_LOG_CHARS)}… (${cleaned.length} characters)` : cleaned;
}

type Fields = Record<string, string | number | boolean | null | undefined>;
/** Names of fields a log line may carry: ids, kinds, counts and durations. Anything else is dropped, not printed. */
const ALLOWED = new Set(["job", "type", "workspace", "attempt", "attempts", "outcome", "ms", "status", "code", "stage", "provider", "count", "queue", "worker", "policy", "reason"]);

/** One line of the operational log: a scope, an event, a few allowed fields, and a cleaned message. */
export function logLine(scope: string, event: string, fields: Fields = {}, message?: unknown): string {
  const kept = Object.entries(fields).filter(([k, v]) => ALLOWED.has(k) && v !== undefined && v !== null).map(([k, v]) => `${k}=${typeof v === "string" ? redact(v).replace(/\s+/g, "_").slice(0, 80) : v}`);
  return `[${scope}] ${event}${kept.length ? ` ${kept.join(" ")}` : ""}${message !== undefined ? `: ${redact(message)}` : ""}`;
}

export const log = {
  info: (scope: string, event: string, fields?: Fields, message?: unknown) => console.log(logLine(scope, event, fields, message)),
  warn: (scope: string, event: string, fields?: Fields, message?: unknown) => console.warn(logLine(scope, event, fields, message)),
};
