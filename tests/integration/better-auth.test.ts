/**
 * Sign-in by Better Auth, on a real database and with nothing outside this process: accounts and the
 * workspace each one gets, passwords, sessions, the two emails (captured by the in-memory mailbox).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { FIRST_WORKSPACE_ID, authAccounts, authSessions, authVerifications, settings, users, workspaces } from "@/db/schema";
import { getAuth, willBeMadeOnPurpose } from "@/lib/auth/better";
import { fakeMail, resetFakeMail } from "@/lib/mail/fake";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { viaProvider } from "../auth-helpers";
import { userOfRequest } from "@/lib/auth";
import { finishSocial, socialFailure } from "@/lib/auth/social";

const env = { MAIL_PROVIDER: "fake", MAIL_USER: "hello@radar.example", ACCOUNT_EMAILS: "on", APP_URL: "https://app.radar.example", AUTH_SECRET: "a-long-secret-for-the-tests-only" };
const tokenIn = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
const signUp = (email: string, password = "Password-1", name = "Nell Harbour") => getAuth().api.signUpEmail({ body: { email, password, name }, returnHeaders: true });
/** The cookie a response set, as the next request would send it. */
const cookieOf = (headers: Headers) => new Headers({ cookie: (headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ") });
const userRow = async (email: string) => (await ownerDb().select().from(users).where(eq(users.email, email)))[0];
/** The library's own words for a refusal. */
const refusal = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    const err = e as { message?: string; body?: { message?: string; code?: string }; status?: unknown };
    return `${err.status ?? ""} ${err.body?.code ?? ""} ${err.body?.message ?? err.message ?? ""}`;
  }
  return "(not refused)";
};

describe("sign-in (Better Auth)", () => {
  beforeEach(async () => {
    resetEnv(env);
    await useTempDb([]);
    resetFakeMail();
  });

  it("gives the first account the product's own workspace and every later one a trial workspace of its own", async () => {
    await signUp("olga@radar.example", "Password-1", "Olga Owner");
    await signUp("Nell@Harbour.example");
    const [olga, nell] = [await userRow("olga@radar.example"), await userRow("nell@harbour.example")];
    // The first account is the product's operator: trusted, and its address needs no confirming.
    expect(olga).toMatchObject({ workspaceId: FIRST_WORKSPACE_ID, role: "owner", emailVerified: true, name: "Olga Owner" });
    // The address is kept in lower case, whatever was typed.
    expect(nell).toMatchObject({ role: "owner", emailVerified: false });
    expect(nell.workspaceId).not.toBe(FIRST_WORKSPACE_ID);
    expect((await ownerDb().select().from(workspaces).where(eq(workspaces.id, nell.workspaceId)))[0]).toMatchObject({ plan: "trial", name: "Nell Harbour's workspace" });
    // Both are new to the product: each workspace starts with the first-run setup.
    const pending = await ownerDb().select().from(settings).where(eq(settings.key, "state:onboarding"));
    expect(pending.map((r) => [r.workspaceId, r.value]).sort()).toEqual([[FIRST_WORKSPACE_ID, "pending"], [nell.workspaceId, "pending"]].sort());
  });

  it("keeps someone who signs up on the waiting list when sign-up is not open, and takes an account made on purpose as it is named", async () => {
    await signUp("olga@radar.example");
    resetEnv({ ...env, SIGNUP_MODE: "waitlist" });
    await signUp("waiting@harbour.example");
    expect(await userRow("waiting@harbour.example")).toMatchObject({ role: "member", emailVerified: false });
    // Made from the command line: an owner who shares the first workspace, trusted, with no setup ahead.
    willBeMadeOnPurpose("second@radar.example", "owner");
    await signUp("second@radar.example");
    expect(await userRow("second@radar.example")).toMatchObject({ role: "owner", workspaceId: FIRST_WORKSPACE_ID, emailVerified: true });
  });

  it("keeps the password as a hash with the account's credentials, and nowhere else", async () => {
    await signUp("olga@radar.example", "Password-1");
    const olga = await userRow("olga@radar.example");
    const creds = await ownerDb().select().from(authAccounts).where(eq(authAccounts.userId, olga.id));
    expect(creds.map((c) => [c.providerId, c.accountId])).toEqual([["credential", olga.id]]);
    expect(creds[0].password).toBeTruthy();
    expect(creds[0].password).not.toContain("Password-1");
    // The account itself carries no password at all.
    expect(Object.keys(olga).some((k) => /password/i.test(k))).toBe(false);
  });

  it("signs in with the right password only, and says the same for a wrong password and an unknown address", async () => {
    await signUp("olga@radar.example", "Password-1");
    const ok = await getAuth().api.signInEmail({ body: { email: "olga@radar.example", password: "Password-1" }, returnHeaders: true });
    expect(ok.response.user.email).toBe("olga@radar.example");
    const wrong = await refusal(getAuth().api.signInEmail({ body: { email: "olga@radar.example", password: "Password-2" } }));
    const unknown = await refusal(getAuth().api.signInEmail({ body: { email: "nobody@radar.example", password: "Password-1" } }));
    expect(wrong).toMatch(/INVALID_EMAIL_OR_PASSWORD/);
    expect(unknown).toBe(wrong);
    // An address that has an account cannot be signed up again.
    expect(await refusal(signUp("olga@radar.example", "Another-pass-1"))).toMatch(/USER_ALREADY_EXISTS|already exists/i);
    expect((await ownerDb().select().from(users)).length).toBe(1);
  });

  it("knows who is signed in from the cookie, with the workspace and the role, until they sign out", async () => {
    const up = await signUp("olga@radar.example");
    const cookie = cookieOf(up.headers);
    const session = await getAuth().api.getSession({ headers: cookie });
    expect(session?.user).toMatchObject({ email: "olga@radar.example", workspaceId: FIRST_WORKSPACE_ID, role: "owner", emailVerified: true });
    // The cookie is not the row's id, and the session is a row that can be ended.
    expect((await ownerDb().select().from(authSessions)).length).toBe(1);
    expect(await getAuth().api.getSession({ headers: new Headers() })).toBeNull();
    expect(await getAuth().api.getSession({ headers: new Headers({ cookie: "better-auth.session_token=forged.value" }) })).toBeNull();
    await getAuth().api.signOut({ headers: cookie });
    expect(await getAuth().api.getSession({ headers: cookie })).toBeNull();
    expect((await ownerDb().select().from(authSessions)).length).toBe(0);
  });

  it("sets a new password by a link sent to the account's own address, once, and signs the account out everywhere", async () => {
    await signUp("olga@radar.example");
    const nell = await signUp("nell@harbour.example", "Old-password-1");
    const before = cookieOf(nell.headers);
    await getAuth().api.requestPasswordReset({ body: { email: "nell@harbour.example" } });
    const mail = fakeMail().sent;
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: "nell@harbour.example", subject: "Choose a new password" });
    expect(mail[0].text).toMatch(/^Hi Nell,/);
    const token = tokenIn(mail[0].text);
    expect(mail[0].text).toContain(`https://app.radar.example/reset-password?token=${token}`);
    // Nothing is sent, and nothing is said, for an address without an account.
    await getAuth().api.requestPasswordReset({ body: { email: "nobody@harbour.example" } });
    expect(fakeMail().sent).toHaveLength(1);

    await getAuth().api.resetPassword({ body: { newPassword: "New-password-2", token } });
    expect(await refusal(getAuth().api.signInEmail({ body: { email: "nell@harbour.example", password: "Old-password-1" } }))).toMatch(/INVALID_EMAIL_OR_PASSWORD/);
    await getAuth().api.signInEmail({ body: { email: "nell@harbour.example", password: "New-password-2" } });
    // The browser that was signed in before is signed out.
    expect(await getAuth().api.getSession({ headers: before })).toBeNull();
    // The link works once.
    expect(await refusal(getAuth().api.resetPassword({ body: { newPassword: "Third-password-3", token } }))).toMatch(/INVALID_TOKEN|invalid/i);
  });

  it("confirms an address by the link sent to it", async () => {
    await signUp("olga@radar.example");
    await signUp("nell@harbour.example");
    await getAuth().api.sendVerificationEmail({ body: { email: "nell@harbour.example" } });
    const mail = fakeMail().sent.at(-1)!;
    expect(mail).toMatchObject({ to: "nell@harbour.example", subject: "Confirm your email address" });
    const token = tokenIn(mail.text);
    expect(mail.text).toContain(`https://app.radar.example/verify-email?token=${token}`);
    expect((await userRow("nell@harbour.example")).emailVerified).toBe(false);
    await getAuth().api.verifyEmail({ query: { token } });
    expect((await userRow("nell@harbour.example")).emailVerified).toBe(true);
    expect(await refusal(getAuth().api.verifyEmail({ query: { token: "not-a-token" } }))).not.toBe("(not refused)");
  });

  it("opens nothing once access is taken away: a session that was ended elsewhere, or an account that was removed", async () => {
    await signUp("olga@radar.example");
    const nell = cookieOf((await signUp("nell@harbour.example")).headers);
    expect(await userOfRequest(nell)).toMatchObject({ email: "nell@harbour.example", role: "owner" });
    // Every session of the account is ended (what a new password does, or an operator): the same cookie finds nobody.
    const row = await userRow("nell@harbour.example");
    await ownerDb().delete(authSessions).where(eq(authSessions.userId, row.id));
    expect(await userOfRequest(nell)).toBeNull();
    // Signed in again, then the account itself is removed: its sessions go with it.
    const again = cookieOf((await getAuth().api.signInEmail({ body: { email: "nell@harbour.example", password: "Password-1" }, returnHeaders: true })).headers);
    expect(await userOfRequest(again)).not.toBeNull();
    await ownerDb().delete(users).where(eq(users.id, row.id));
    expect(await userOfRequest(again)).toBeNull();
    expect(await ownerDb().select().from(authSessions).where(eq(authSessions.userId, row.id))).toEqual([]);
  });

  it("makes no account and no session when the sign-in at Google is cancelled or its answer is not the one that was asked for", async () => {
    resetEnv({ ...env, GOOGLE_CLIENT_ID: "google-app-id", GOOGLE_CLIENT_SECRET: "google-app-secret" });
    const back = (query: string) => finishSocial("google", new Request(`https://app.radar.example/auth/google/callback?${query}`), "https://app.radar.example");
    // The person pressed Cancel on Google's page.
    const cancelled = await back("error=access_denied&state=whatever");
    expect(cancelled.status).toBeGreaterThanOrEqual(300);
    expect(cancelled.status).toBeLessThan(400);
    expect(cancelled.headers.get("location") ?? "").not.toContain("/auth/done");
    // A code with a state this browser never asked with (a forged or replayed answer).
    const forged = await back("code=some-code&state=never-issued");
    expect(forged.headers.get("location") ?? "").not.toContain("/auth/done");
    expect((forged.headers.getSetCookie?.() ?? []).join(";")).not.toContain("session_token=ey");
    expect(await ownerDb().select().from(users)).toEqual([]);
    expect(await ownerDb().select().from(authSessions)).toEqual([]);
    // What the person reads afterwards.
    expect(socialFailure("access_denied")).toBe("The sign-in was cancelled.");
    expect(socialFailure("account_not_linked")).toMatch(/already exists/);
  });

  it("keeps nothing a provider hands over for acting on someone's behalf: signing in is not a grant to read their mail", async () => {
    const res = await viaProvider("microsoft", { id: "ms-subject-9", email: "mia@meadow.example", name: "Mia Meadow" });
    if ("error" in res) throw new Error(res.error);
    const stored = (await ownerDb().select().from(authAccounts).where(eq(authAccounts.userId, res.userId)))[0];
    expect(stored).toMatchObject({ providerId: "microsoft", accountId: "ms-subject-9", accessToken: null, refreshToken: null, idToken: null, password: null });
    expect(JSON.stringify(await ownerDb().select().from(authAccounts))).not.toContain("test-access-token");
  });

  it("keeps what it stores out of every workspace: accounts, sessions and proofs belong to none", async () => {
    await signUp("olga@radar.example");
    await getAuth().api.requestPasswordReset({ body: { email: "olga@radar.example" } });
    expect((await ownerDb().select().from(authVerifications)).length).toBeGreaterThan(0);
    // They carry no workspace, and the application's role has no rights on them at all: only the sign-in's own role has.
    const rights = await ownerDb().execute(`select table_name, grantee from information_schema.role_table_grants where table_name in ('auth_sessions', 'auth_accounts', 'auth_verifications') and grantee in ('radar_app', 'radar_worker', 'PUBLIC')`);
    expect(rights.rows).toEqual([]);
    const db = await (await import("@/db/client")).getDb();
    for (const table of [authVerifications, authSessions, authAccounts]) await expect(db.select().from(table)).rejects.toThrow();
  });
});
