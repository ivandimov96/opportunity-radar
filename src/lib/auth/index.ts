/**
 * Who is signed in, and what they may open. Signing in itself (passwords, sessions, Google, Microsoft, the
 * links sent by email) is Better Auth's (./better.ts, decision D79); this file is the application's side of
 * it: the questions pages and actions ask, in the application's own terms.
 *
 * Nothing here returns or logs a password, a hash or a session token.
 */
import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { firstRow } from "@/db/client";
import { authDb } from "./db";
import { runUnscoped } from "@/db/scope";
import { authAccounts, users } from "@/db/schema";
import { nowIso } from "@/lib/ids";
import { accountEmailsOn } from "./account-emails";
import { markOnboardingPending, onboardingPending, roleForSignup, signupsOpen, workspaceForNewUser, type Role } from "./accounts";
import { getAuth, willBeMadeOnPurpose } from "./better";
import { WELCOME_COOKIE, WELCOME_SECONDS } from "./token";

export { markOnboardingPending, roleForSignup, signupsOpen, workspaceForNewUser, type Role };

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** The workspace this user works in: every search, business and email they see belongs to it. */
  workspaceId: string;
  /** When the address was confirmed as theirs; null = not yet. Left out where it was not looked up. */
  emailVerifiedAt?: string | null;
}

type AuthUser = { id: string; email: string; name: string; emailVerified: boolean; updatedAt?: Date | string; workspaceId?: string | null; role?: string | null };
const iso = (d: Date | string | undefined) => (d instanceof Date ? d.toISOString() : typeof d === "string" ? d : nowIso());
const toSessionUser = (u: AuthUser): SessionUser => ({ id: u.id, email: u.email, name: u.name, role: u.role === "owner" ? "owner" : "member", workspaceId: String(u.workspaceId ?? ""), emailVerifiedAt: u.emailVerified ? iso(u.updatedAt) : null });

/** The cookies of the request being answered, as headers; empty outside a request (a script, a job, a test). */
async function requestHeaders(): Promise<Headers> {
  try {
    const h = await headers();
    const cookie = typeof h?.get === "function" ? h.get("cookie") : null;
    if (cookie) return new Headers({ cookie });
    // Where only the cookie jar is at hand.
    const jar = await cookies();
    const all = typeof jar?.getAll === "function" ? jar.getAll() : [];
    return new Headers(all.length ? { cookie: all.map((c) => `${c.name}=${c.value}`).join("; ") } : {});
  } catch (err) {
    unstable_rethrow(err); // the framework's own signals (a page that must render per request) pass through
    return new Headers();
  }
}

/** What goes wrong inside Better Auth, in the words its API uses (never shown to a person as they are). */
const codeOf = (err: unknown): string => String((err as { body?: { code?: string } } | null)?.body?.code ?? "");

/** Where someone goes right after signing in: the waiting page, the address still to confirm, the first-run setup still ahead of them, or `next`. */
export async function landingAfterSignIn(user: SessionUser, next = "/"): Promise<string> {
  if (user.role !== "owner") return "/welcome";
  if (mustConfirmEmail(user)) return "/verify-email";
  return (await onboardingPending(user.workspaceId)) ? "/setup" : next;
}

/**
 * Whether the person still has to confirm their address before the app opens: asked only while the product
 * sends its own emails, and only of an account that was looked up and found unconfirmed.
 */
export const mustConfirmEmail = (user: SessionUser) => accountEmailsOn() && user.emailVerifiedAt === null;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();
export const isEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
/** What a password must be: long enough to resist guessing, with a letter and a digit. Returns what is wrong, or null. */
export function passwordProblem(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 200) return "That password is too long.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Use at least one letter and one number.";
  return null;
}

/**
 * Creates an account with a password. The very first account owns the first workspace; a later one owns a new
 * workspace of its own (or waits for one, see `signupsOpen`). In a request it is also signed in.
 * `role`: an account made on purpose (a script, a test) names its role and skips the first-run setup.
 */
export async function createUser(input: { email: string; password: string; name?: string; role?: Role }): Promise<{ ok: true; user: SessionUser } | { ok: false; error: string }> {
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) return { ok: false, error: "That does not look like an email address." };
  const problem = passwordProblem(input.password);
  if (problem) return { ok: false, error: problem };
  const db = authDb();
  if (await runUnscoped(() => db.select({ id: users.id }).from(users).where(eq(users.email, email)).then(firstRow))) return { ok: false, error: "An account with this email already exists. Sign in instead." };
  if (input.role) willBeMadeOnPurpose(email, input.role);
  try {
    const res = await getAuth().api.signUpEmail({ body: { email, password: input.password, name: (input.name ?? "").trim().slice(0, 80) }, headers: await requestHeaders() });
    return { ok: true, user: toSessionUser(res.user as AuthUser) };
  } catch (err) {
    unstable_rethrow(err);
    if (/USER_ALREADY_EXISTS/.test(codeOf(err))) return { ok: false, error: "An account with this email already exists. Sign in instead." };
    console.warn("[auth] an account could not be created:", codeOf(err) || (err instanceof Error ? err.message : err));
    return { ok: false, error: "The account could not be created just now. Try again in a moment." };
  }
}

/**
 * Signs in with an email and a password: the user, or null. The answer is the same for a wrong password and
 * for an address without an account. In a request the session cookie is set.
 */
export async function checkLogin(emailRaw: string, password: string): Promise<SessionUser | null> {
  try {
    const res = await getAuth().api.signInEmail({ body: { email: normalizeEmail(emailRaw), password }, headers: await requestHeaders() });
    return toSessionUser(res.user as AuthUser);
  } catch (err) {
    unstable_rethrow(err);
    return null;
  }
}

/**
 * Right after signing in or up (the session itself was made by Better Auth): notes the moment, and lets the
 * page they land on greet them once with the radar (see src/app/loading.tsx). It says nothing about who they are.
 */
export async function startSession(user: SessionUser): Promise<void> {
  const db = authDb();
  await runUnscoped(() => db.update(users).set({ lastLoginAt: nowIso() }).where(eq(users.id, user.id)));
  try {
    (await cookies()).set(WELCOME_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: WELCOME_SECONDS });
  } catch (err) {
    unstable_rethrow(err); // outside a request there is no browser to greet
  }
}

export async function endSession(): Promise<void> {
  try {
    await getAuth().api.signOut({ headers: await requestHeaders() });
  } catch (err) {
    unstable_rethrow(err); // already signed out is signed out
  }
}

/** Who is signed in on this request, checked against the database; null when nobody is. */
export async function currentUser(): Promise<SessionUser | null> {
  const h = await requestHeaders();
  if (!h.get("cookie")) return null;
  try {
    const session = await getAuth().api.getSession({ headers: h });
    return session ? toSessionUser(session.user as AuthUser) : null;
  } catch (err) {
    unstable_rethrow(err);
    return null;
  }
}

/** The same, for the request guard, which has the request itself in hand (src/proxy.ts). */
export async function userOfRequest(requestHeadersGiven: Headers): Promise<SessionUser | null> {
  const cookie = requestHeadersGiven.get("cookie");
  if (!cookie) return null;
  try {
    const session = await getAuth().api.getSession({ headers: new Headers({ cookie }) });
    return session ? toSessionUser(session.user as AuthUser) : null;
  } catch {
    return null;
  }
}

/** How an account signs in: with a password of its own, or through Google or Microsoft. */
export async function signInMethod(userId: string): Promise<"password" | "google" | "microsoft"> {
  const db = authDb();
  const rows = await runUnscoped(() => db.select({ provider: authAccounts.providerId }).from(authAccounts).where(eq(authAccounts.userId, userId)));
  if (rows.some((r) => r.provider === "credential")) return "password";
  return rows.some((r) => r.provider === "microsoft") ? "microsoft" : rows.some((r) => r.provider === "google") ? "google" : "password";
}

/**
 * Changes the password of the signed-in account after checking the current one. Every other session of the
 * account ends; the one asking stays signed in.
 */
export async function changePassword(user: SessionUser, current: string, next: string): Promise<string | null> {
  const problem = passwordProblem(next);
  if (problem) return problem;
  if (current === next) return "Choose a password that is different from the current one.";
  try {
    await getAuth().api.changePassword({ body: { currentPassword: current, newPassword: next, revokeOtherSessions: true }, headers: await requestHeaders() });
    return null;
  } catch (err) {
    unstable_rethrow(err);
    if (/INVALID_PASSWORD|CREDENTIAL_ACCOUNT_NOT_FOUND/.test(codeOf(err))) return "The current password is not right.";
    console.warn(`[auth] the password of ${user.id} could not be changed:`, codeOf(err) || (err instanceof Error ? err.message : err));
    return "The password could not be changed just now. Try again in a moment.";
  }
}

/** For everything that touches the workspace: the signed-in owner, or a redirect to the sign-in page. */
export async function requireOwner(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "owner") redirect("/welcome");
  // Nothing of the workspace opens before the address is confirmed.
  if (mustConfirmEmail(user)) redirect("/verify-email");
  return user;
}
