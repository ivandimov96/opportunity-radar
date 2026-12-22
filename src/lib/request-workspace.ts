/**
 * The web application's answer to "which workspace is this request for?": the signed-in user's.
 * Loaded by the web application only (src/instrumentation.ts, src/proxy.ts, the root layout): it uses the
 * web framework, which the worker must not load. Importing it registers the answer (src/lib/workspace.ts).
 */
import { cache } from "react";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { sessionCookieOf } from "@/lib/auth/token";
import { setRequestWorkspace } from "@/lib/workspace";

/**
 * Looked up once per page render (React's `cache`; in actions and API routes, where there is no render to
 * tie it to, it is simply looked up again). Outside a request there are no cookies to read and the lookup
 * throws: that is "no user", not an error.
 */
const signedInWorkspace = cache(async (): Promise<string | null> => {
  try {
    return (await currentUser())?.workspaceId ?? null;
  } catch (err) {
    unstable_rethrow(err); // the framework's own signals (a redirect, a page that must render per request) pass through
    return null;
  }
});

// A statement asks this every time, and outside a page render nothing remembers the answer (an action or an
// API route looks the session up again). The workspace of a session never changes, so it is remembered for a
// minute by the session's own cookie. This is not a permission: who may do what is still checked against the
// live session on every request (the request guard and requireOwner); a signed-out cookie finds no user
// there, whatever is remembered here.
const remembered = new Map<string, { workspaceId: string; until: number }>();

/** The workspace of the request being answered: the signed-in user's, or null when nobody is signed in. */
export async function workspaceOfRequest(): Promise<string | null> {
  let key: string | null = null;
  try {
    key = sessionCookieOf(await cookies());
  } catch (err) {
    unstable_rethrow(err);
  }
  const hit = key ? remembered.get(key) : undefined;
  if (hit && hit.until > Date.now()) return hit.workspaceId;
  const found = await signedInWorkspace();
  if (key && found) {
    if (remembered.size > 5000) remembered.clear();
    remembered.set(key, { workspaceId: found, until: Date.now() + 60_000 });
  }
  return found;
}

/** Signing out: what was remembered for this browser's session is dropped at once, not a minute later. */
export function forgetWorkspaceOfRequest(headers: Headers): void {
  const key = sessionCookieOf({ get: (name: string) => {
    const hit = (headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${name}=`));
    return hit ? { value: decodeURIComponent(hit.slice(name.length + 1)) } : undefined;
  } });
  if (key) remembered.delete(key);
}

setRequestWorkspace(workspaceOfRequest);
