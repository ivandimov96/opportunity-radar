/**
 * URL guard for untrusted website addresses. Pages are fetched by Firecrawl,
 * but every URL still passes through here before it leaves the application
 * (scrape and map requests, robots.txt, website-finder candidates):
 *  - http/https only, default ports only, no credentials in the URL
 *  - the hostname must resolve to public addresses only (no private, loopback,
 *    link-local, multicast or cloud-metadata ranges)
 */
import dns from "node:dns/promises";
import net from "node:net";

export class UrlBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UrlBlockedError";
  }
}

export const RESEARCH_USER_AGENT = "OpportunityRadarBot/0.1 (+https://github.com/opportunity-radar; respectful research crawler)";

function ipv4ToInt(ip: string) {
  return ip.split(".").reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}

const PRIVATE_V4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const;

export function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (ipv4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === "::" || v === "::1") return true;
    if (v.startsWith("fe80:") || v.startsWith("fc") || v.startsWith("fd")) return true; // link-local, ULA
    if (v.startsWith("ff")) return true; // multicast
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    if (v.startsWith("64:ff9b:")) return true; // NAT64 - be conservative
    return false;
  }
  return true;
}

export function validateUrlShape(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UrlBlockedError(`Invalid URL: ${raw}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new UrlBlockedError(`Blocked protocol: ${u.protocol}`);
  if (u.username || u.password) throw new UrlBlockedError("Credentials in URL are not allowed");
  if (u.port && u.port !== "80" && u.port !== "443") throw new UrlBlockedError(`Blocked port: ${u.port}`);
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes("."))
    throw new UrlBlockedError(`Blocked host: ${host}`);
  if (net.isIP(host.replace(/^\[|\]$/g, "")) && isPrivateIp(host.replace(/^\[|\]$/g, ""))) throw new UrlBlockedError(`Blocked private IP: ${host}`);
  return u;
}

/** Resolve and validate; returns a public address. Exported for tests. */
export async function resolvePublicAddress(hostname: string, lookup = dns.lookup): Promise<{ address: string; family: 4 | 6 }> {
  const bare = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) {
    if (isPrivateIp(bare)) throw new UrlBlockedError(`Blocked private IP: ${bare}`);
    return { address: bare, family: net.isIPv6(bare) ? 6 : 4 };
  }
  let results: { address: string; family: number }[];
  try {
    results = await lookup(bare, { all: true });
  } catch (err) {
    throw new UrlBlockedError(`DNS lookup failed for ${bare}: ${(err as Error).message}`);
  }
  if (!results.length) throw new UrlBlockedError(`DNS returned no addresses for ${bare}`);
  for (const r of results) if (isPrivateIp(r.address)) throw new UrlBlockedError(`Host ${bare} resolves to a blocked address (${r.address})`);
  const pick = results.find((r) => r.family === 4) ?? results[0];
  return { address: pick.address, family: pick.family === 6 ? 6 : 4 };
}

let lookupForTests: typeof dns.lookup | null = null;
/**
 * Test hook: a stand-in for DNS, for a process whose websites are made up (the isolated demo of scripts/demo).
 * Refused outside a test environment: in development and production the real lookup is the only one.
 */
export function _setLookupForTests(fn: typeof dns.lookup | null) {
  if (fn && process.env.APP_ENV !== "test" && process.env.NODE_ENV !== "test") throw new Error("The address check can only be stood in for in a test environment (APP_ENV=test).");
  lookupForTests = fn;
}

/** Shape and DNS checks in one call. Throws UrlBlockedError. */
export async function assertPublicUrl(raw: string, lookup = lookupForTests ?? dns.lookup): Promise<URL> {
  const u = validateUrlShape(raw);
  await resolvePublicAddress(u.hostname, lookup);
  return u;
}

// ------------------------------------------------------------------ requests made by this process itself
/**
 * A lookup for node's own connections that refuses a private, local or metadata address AT THE MOMENT THE
 * CONNECTION IS MADE. Checking a name first and connecting afterwards leaves a gap: the name can answer with
 * a public address for the check and an internal one for the connection.
 */
export function guardedLookup(hostname: string, options: unknown, callback: (err: NodeJS.ErrnoException | null, address?: string | { address: string; family: number }[], family?: number) => void): void {
  const opts = (typeof options === "object" && options ? options : {}) as { all?: boolean };
  dns.lookup(hostname, { all: true }).then(
    (results) => {
      const bad = results.find((r) => isPrivateIp(r.address));
      if (!results.length || bad) return callback(Object.assign(new Error(bad ? `Host ${hostname} resolves to a blocked address (${bad.address})` : `DNS returned no addresses for ${hostname}`), { code: "EBLOCKED" }));
      if (opts.all) return callback(null, results);
      const pick = results.find((r) => r.family === 4) ?? results[0];
      callback(null, pick.address, pick.family);
    },
    (err) => callback(err as NodeJS.ErrnoException),
  );
}

export interface GuardedResponse {
  ok: boolean;
  status: number;
  finalUrl: string;
  text: () => Promise<string>;
}

/**
 * GET by this process itself, for the few things it fetches directly from a site it does not know (robots.txt).
 * Every hop is checked: scheme, port, no credentials, no local name, and the address at connection time.
 * Redirects are followed by hand, a few at most, each one checked like the first and only within the same
 * site (the same registrable host or its www form). The body is cut at `maxBytes`; nothing returned is executed.
 */
export async function guardedGet(raw: string, opts: { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number; maxRedirects?: number } = {}): Promise<GuardedResponse> {
  const http = await import("node:http");
  const https = await import("node:https");
  const maxBytes = opts.maxBytes ?? 500_000;
  const sameSite = (a: string, b: string) => a.replace(/^www\./, "") === b.replace(/^www\./, "");
  let url = validateUrlShape(raw);
  const first = url.hostname.toLowerCase();
  for (let hop = 0; ; hop++) {
    const current = url;
    const res = await new Promise<{ status: number; location: string | null; body: string }>((resolve, reject) => {
      const lib = current.protocol === "https:" ? https : http;
      const req = lib.get(current, { headers: opts.headers, lookup: guardedLookup as never, timeout: opts.timeoutMs ?? 8000 }, (r) => {
        const chunks: Buffer[] = [];
        let size = 0;
        r.on("data", (c: Buffer) => {
          size += c.length;
          if (size <= maxBytes) chunks.push(c);
          else r.destroy();
        });
        const done = () => resolve({ status: r.statusCode ?? 0, location: r.headers.location ?? null, body: Buffer.concat(chunks).toString("utf8") });
        r.on("end", done);
        r.on("close", done);
        r.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("timed out")));
      req.on("error", (err) => reject((err as NodeJS.ErrnoException).code === "EBLOCKED" ? new UrlBlockedError(err.message) : err));
    });
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop >= (opts.maxRedirects ?? 3)) throw new UrlBlockedError("Too many redirects");
      const next = validateUrlShape(new URL(res.location, current).toString());
      if (!sameSite(next.hostname.toLowerCase(), first)) throw new UrlBlockedError(`Redirect to another site refused: ${next.hostname}`);
      url = next;
      continue;
    }
    return { ok: res.status >= 200 && res.status < 300, status: res.status, finalUrl: current.toString(), text: async () => res.body };
  }
}

/** Ports a mail server is reached on. Anything else is not a mail server this product talks to. */
export const MAIL_PORTS = { smtp: [25, 465, 587, 2525], imap: [143, 993] };

/**
 * A mail server a customer typed in by hand must be a public one, on a mail port: the product connects to it
 * from inside its own network, and must not be made to knock on doors there.
 */
export async function assertPublicMailServer(host: string, port: number, kind: "smtp" | "imap", lookup = dns.lookup): Promise<void> {
  const name = host.trim().toLowerCase();
  if (!MAIL_PORTS[kind].includes(port)) throw new UrlBlockedError(`Port ${port} is not one a mail server is reached on (${MAIL_PORTS[kind].join(", ")}).`);
  if (!name || name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local") || name.endsWith(".internal") || (!name.includes(".") && !net.isIP(name))) throw new UrlBlockedError(`"${host}" is not a public mail server.`);
  await resolvePublicAddress(name, lookup);
}
