/**
 * The product's own emails to its users: confirming an address at sign-up, the product's own sender, and a
 * new password from inside the account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { resetEnv, useTempDb, ownerDb } from "../helpers";
import { viaProvider } from "../auth-helpers";
import { authAccounts, authSessions, authVerifications, users } from "@/db/schema";
import { changePassword, checkLogin, createUser, currentUser, landingAfterSignIn, mustConfirmEmail, signInMethod } from "@/lib/auth";
import { _setAccountTransport, sendAccountEmail } from "@/lib/auth/account-mail";
import { accountEmailsOn } from "@/lib/auth/account-emails";
import { requestPasswordReset, resetPassword } from "@/lib/auth/reset";
import { sendVerification, verifyEmail } from "@/lib/auth/verify";
import { fakeMail, resetFakeMail } from "@/lib/mail/fake";

// A browser, as far as signing in goes: the cookies it was given are the cookies it sends.
const browser = vi.hoisted(() => {
  const jar = new Map<string, string>();
  // As a browser sends them: the value encoded the way the server's Set-Cookie carried it.
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("; ");
  const nextHeaders = () => ({
    headers: async () => new Headers(jar.size ? { cookie: cookieHeader() } : {}),
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      set: (name: string, value: string, opts?: { maxAge?: number }) => void (value && opts?.maxAge !== 0 ? jar.set(name, value) : jar.delete(name)),
      delete: (name: string) => void jar.delete(name),
    }),
  });
  return { jar, nextHeaders };
});
vi.mock("next/headers", () => browser.nextHeaders());

/**
 * Signs this browser in. In the running app the sign-in library hands the cookie to Next.js itself; a test
 * cannot stand in for that hand-over inside the library, so the cookie of the answer is put in the jar here.
 */
async function signInThisBrowser(email: string, password: string) {
  const { getAuth } = await import("@/lib/auth/better");
  const res = await getAuth().api.signInEmail({ body: { email, password }, returnHeaders: true });
  for (const c of res.headers.getSetCookie()) {
    const [pair] = c.split(";");
    const at = pair.indexOf("=");
    browser.jar.set(pair.slice(0, at), decodeURIComponent(pair.slice(at + 1)));
  }
  return res.response.user;
}

const ORIGIN = "https://app.radar.example";
const env = { MAIL_PROVIDER: "fake", MAIL_USER: "hello@radar.example", ACCOUNT_EMAILS: "on", APP_URL: ORIGIN, AUTH_SECRET: "a-long-secret-for-the-tests-only" };
const tokenIn = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]).searchParams.get("token")!;
const userById = async (db: Awaited<ReturnType<typeof useTempDb>>, id: string) => (await ownerDb().select().from(users).where(eq(users.id, id)))[0];

describe("the product's own emails", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  beforeEach(async () => {
    resetEnv(env);
    db = await useTempDb();
    resetFakeMail();
    browser.jar.clear();
    await createUser({ email: "owner@radar.example", password: "Password-1", name: "Olga Owner" });
    browser.jar.clear();
  });
  afterEach(() => {
    _setAccountTransport(null);
    vi.useRealTimers();
  });

  it("someone who signs up confirms their address before the app opens; the first account and Google sign-ups do not have to", async () => {
    const owner = (await checkLogin("owner@radar.example", "Password-1"))!;
    expect(mustConfirmEmail(owner)).toBe(false);
    browser.jar.clear();
    const made = await createUser({ email: "nell@harbour.example", password: "Password-2", name: "Nell Harbour" });
    if (!made.ok) throw new Error("not created");
    expect(mustConfirmEmail(made.user)).toBe(true);
    expect(await landingAfterSignIn(made.user)).toBe("/verify-email");

    expect(await sendVerification(made.user.id, ORIGIN)).toBe(true);
    const mail = fakeMail().sent;
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: "nell@harbour.example", subject: "Confirm your email address" });
    const token = tokenIn(mail[0].text);
    expect(mail[0].text).toContain(`${ORIGIN}/verify-email?token=${token}`);
    // The link carries its own proof, signed: nothing of it is kept in the database to be read there.
    expect(await ownerDb().select().from(authVerifications)).toHaveLength(0);

    expect(await verifyEmail("made-up")).toBeNull();
    expect(await verifyEmail(`${token.slice(0, -3)}abc`)).toBeNull(); // a changed link is no link
    expect(await verifyEmail(token)).toBe("nell@harbour.example");
    const nell = (await checkLogin("nell@harbour.example", "Password-2"))!;
    expect(mustConfirmEmail(nell)).toBe(false);
    expect(await landingAfterSignIn(nell)).toBe("/setup");
    expect(await sendVerification(nell.id, ORIGIN)).toBe(false); // nothing more to confirm

    // Google vouches for the address of its own account: nothing to confirm.
    const google = await viaProvider("google", { id: "google-subject-gina", email: "gina@gmail.example", name: "Gina Google" });
    if ("error" in google) throw new Error(google.error);
    expect((await userById(db, google.userId)).emailVerified).toBe(true);
    expect(await signInMethod(google.userId)).toBe("google");
  });

  it("a link is good for a day, a password link to the mailbox also confirms the address, and Google never opens an account made with a password", async () => {
    const made = await createUser({ email: "nell@harbour.example", password: "Password-2" });
    if (!made.ok) throw new Error("not created");
    browser.jar.clear();
    expect(await sendVerification(made.user.id, ORIGIN)).toBe(true);
    const link = tokenIn(fakeMail().sent[0].text);
    // A day and an hour later the link has stopped working.
    vi.useFakeTimers({ now: Date.now() + 25 * 3_600_000, toFake: ["Date"] });
    expect(await verifyEmail(link)).toBeNull();
    vi.useRealTimers();
    expect((await userById(db, made.user.id)).emailVerified).toBe(false);
    // Choosing a new password through a link sent to the mailbox shows the address is theirs.
    resetFakeMail();
    await requestPasswordReset("nell@harbour.example", ORIGIN);
    expect(await resetPassword(tokenIn(fakeMail().sent[0].text), "New-password-3")).toMatchObject({ ok: true });
    expect(mustConfirmEmail((await checkLogin("nell@harbour.example", "New-password-3"))!)).toBe(false);
    browser.jar.clear();

    // An account made with a password is not opened by a Google account that reports the same address: an
    // address is not an identity. (The older sign-in did open it; see STATUS.md, finding F6.)
    const other = await createUser({ email: "gina@gmail.example", password: "Password-4" });
    if (!other.ok) throw new Error("not created");
    const refused = await viaProvider("google", { id: "google-subject-gina", email: "gina@gmail.example", name: "Gina" });
    expect(refused).toEqual({ error: expect.stringMatching(/account not linked/i) });
    expect(await ownerDb().select().from(authAccounts).where(eq(authAccounts.userId, other.user.id))).toHaveLength(1);
    expect((await userById(db, other.user.id)).emailVerified).toBe(false);
    expect(await signInMethod(other.user.id)).toBe("password");
  });

  it("asks nobody to confirm while the product sends no emails of its own", async () => {
    resetEnv({ ...env, ACCOUNT_EMAILS: undefined });
    expect(accountEmailsOn()).toBe(false);
    const made = await createUser({ email: "nell@harbour.example", password: "Password-2" });
    if (!made.ok) throw new Error("not created");
    expect(mustConfirmEmail(made.user)).toBe(false);
    expect(await landingAfterSignIn(made.user)).toBe("/setup");
    expect(await sendVerification(made.user.id, ORIGIN)).toBe(false);
    expect(fakeMail().sent).toHaveLength(0);
  });

  it("uses the product's own sender when one is set up, and never the first workspace's mailbox then", async () => {
    resetEnv({ MAIL_PROVIDER: "fake", MAIL_USER: "hello@radar.example", ACCOUNT_SMTP_HOST: "smtp.mail.example", ACCOUNT_SMTP_USER: "postmaster@radar.example", ACCOUNT_SMTP_PASSWORD: "secret", ACCOUNT_MAIL_FROM: "accounts@radar.example" });
    expect(accountEmailsOn()).toBe(true); // on by having a sender, without the switch
    const out: { from: string; to: string; subject: string; text: string }[] = [];
    _setAccountTransport({ sendMail: async (m) => void out.push(m) });
    expect(await sendAccountEmail({ to: "nell@harbour.example", subject: "Hello", text: "Body" })).toBe(true);
    expect(out).toEqual([{ from: '"Opportunity Radar" <accounts@radar.example>', to: "nell@harbour.example", subject: "Hello", text: "Body" }]);
    expect(fakeMail().sent).toHaveLength(0);
  });

  it("changes the password from inside the account: the current one is asked for, and every other device is signed out", async () => {
    // Another device, signed in earlier.
    await checkLogin("owner@radar.example", "Password-1");
    browser.jar.clear();
    // This browser.
    await signInThisBrowser("owner@radar.example", "Password-1");
    const owner = (await currentUser())!;
    expect(owner).toMatchObject({ email: "owner@radar.example", role: "owner" });
    expect(await signInMethod(owner.id)).toBe("password");
    const sessionsOf = () => ownerDb().select().from(authSessions).where(eq(authSessions.userId, owner.id));
    // Signed in on several devices (signing up signed the first one in).
    const before = (await sessionsOf()).length;
    expect(before).toBeGreaterThanOrEqual(2);
    expect(await changePassword(owner, "wrong-password-9", "New-password-2")).toBe("The current password is not right.");
    expect(await changePassword(owner, "Password-1", "short")).toBe("Use at least 8 characters.");
    expect(await changePassword(owner, "Password-1", "Password-1")).toMatch(/different/);
    expect(await sessionsOf()).toHaveLength(before); // nothing changed yet
    expect(await changePassword(owner, "Password-1", "New-password-2")).toBeNull();
    // The one asking stays signed in (with a session made anew); the other device does not.
    expect(await sessionsOf()).toHaveLength(1);
    browser.jar.clear();
    expect(await checkLogin("owner@radar.example", "Password-1")).toBeNull();
    expect((await checkLogin("owner@radar.example", "New-password-2"))?.id).toBe(owner.id);
  });
});
