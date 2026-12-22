/**
 * The names of the cookies around signing in. The session cookie itself is Better Auth's: it carries a signed
 * token, and whether it is worth anything is asked of the database on every request (src/proxy.ts).
 */
/** Better Auth's session cookie, as it is named over http and (with the "secure" prefix) over https. */
export const SESSION_COOKIES = ["better-auth.session_token", "__Secure-better-auth.session_token"] as const;
/** Set for a few seconds when someone has just signed in or up: the first page they land on greets them with the radar. */
export const WELCOME_COOKIE = "radar_welcome";
export const WELCOME_SECONDS = 15;
export type { Role } from "./accounts";

/** The value of the session cookie of a request, if it carries one. Says nothing about whether the session exists. */
export function sessionCookieOf(jar: { get(name: string): { value: string } | undefined }): string | null {
  for (const name of SESSION_COOKIES) {
    const v = jar.get(name)?.value;
    if (v) return v;
  }
  return null;
}
