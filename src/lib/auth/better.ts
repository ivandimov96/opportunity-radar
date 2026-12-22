/**
 * Sign-in by Better Auth (decision D79): a password of one's own, Google, or Microsoft.
 *
 * What it owns: accounts' credentials, sessions and their cookie, the links that confirm an address or set a
 * new password, and the exchange with Google and Microsoft. What stays the application's: which workspace an
 * account gets, whether it is an owner or waits on the list, the wording of the emails, and every decision on
 * what a signed-in person may do (src/lib/auth/index.ts).
 *
 * It has a connection of its own, by a database role of its own (src/lib/auth/db.ts, `radar_auth`): everything
 * it touches belongs to no workspace, the application's role cannot open any of it, and finding out who is
 * signed in is the very lookup a request's workspace is worked out from.
 *
 * An identity at Google or Microsoft is the provider's own id for the person. An email address never opens
 * an account that was made another way: accounts are not linked by address (`accountLinking` is off).
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { drizzle } from "drizzle-orm/node-postgres";
import { authDatabaseUrl, authPool, closeAuthDb } from "./db";
import { betterAuthLimitStorage } from "./limits";
import { newId } from "@/lib/ids";
import { sendAccountEmail } from "./account-mail";
import { resetEmail, verificationEmail } from "./emails";
import * as tables from "./tables";

export const SESSION_DAYS = 30;
/** The address confirmation works for a day, the link for a new password for an hour. */
export const VERIFY_LINK_SECONDS = 24 * 3600;
export const RESET_LINK_SECONDS = 3600;
/** The paths registered with Google and Microsoft as redirect addresses: they stay as they were. */
export const GOOGLE_CALLBACK = "/auth/google/callback";
export const MICROSOFT_CALLBACK = "/auth/microsoft/callback";

/** An account made on purpose (a script, a test) names its role; one someone signs up for themselves does not. */
const madeOnPurpose = new Map<string, "owner" | "member">();
export function willBeMadeOnPurpose(email: string, role: "owner" | "member") {
  madeOnPurpose.set(email.toLowerCase(), role);
}

/** An account row without what the provider handed over for acting on the person's behalf. */
function withoutProviderTokens<T extends Record<string, unknown>>(account: T): T {
  const kept: Record<string, unknown> = { ...account };
  for (const k of ["accessToken", "refreshToken", "idToken", "accessTokenExpiresAt", "refreshTokenExpiresAt"]) if (k in kept) kept[k] = null;
  return kept as T;
}

const secret = () => {
  const s = process.env.AUTH_SECRET?.trim();
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test") throw new Error("AUTH_SECRET is missing or shorter than 16 characters: nobody can sign in.");
  // Development and tests only: sessions made with it are worth nothing anywhere else.
  return "development-only-secret-not-for-production";
};
const baseUrl = () => (process.env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, "");

function build() {
  const pool = authPool();
  const google = process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET ? { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, redirectURI: `${baseUrl()}${GOOGLE_CALLBACK}`, prompt: "select_account" as const } : undefined;
  const microsoft = process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET ? { clientId: process.env.MICROSOFT_CLIENT_ID, clientSecret: process.env.MICROSOFT_CLIENT_SECRET, tenantId: "common", redirectURI: `${baseUrl()}${MICROSOFT_CALLBACK}`, prompt: "select_account" as const } : undefined;

  const auth = betterAuth({
    appName: "Opportunity Radar",
    secret: secret(),
    baseURL: baseUrl(),
    basePath: "/api/auth",
    database: drizzleAdapter(drizzle(pool), { provider: "pg", schema: tables }),
    advanced: { database: { generateId: () => newId() } },
    user: {
      additionalFields: {
        // Decided by the application when the account is made (the hook below), never taken from a form.
        workspaceId: { type: "string", required: false, input: false },
        role: { type: "string", required: false, input: false },
      },
    },
    session: { expiresIn: SESSION_DAYS * 86_400, updateAge: 86_400 },
    // Only a hash of a link's secret is kept: reading the database gives nobody a working link.
    // Used-up and outdated links are cleared by the application (reset.ts), which counts the links of the last hour.
    verification: { storeIdentifier: "hashed", disableCleanup: true },
    // An address is no proof of identity across providers: a Google or Microsoft sign-in never opens an
    // account that was made with a password, or with the other provider, because the address is the same.
    // Should a provider's token ever be stored after all, it is stored encrypted (see the hooks below: none is).
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      // The application decides what an unconfirmed account may see (it is kept to the "confirm your address" page).
      requireEmailVerification: false,
      minPasswordLength: 8,
      maxPasswordLength: 200,
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      // A new password signs the account out everywhere.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const mail = resetEmail(user.name, `${baseUrl()}/reset-password?token=${token}`);
        await sendAccountEmail({ to: user.email, ...mail });
      },
    },
    emailVerification: {
      // Sent by the application when it chooses to (only while the product sends its own emails).
      sendOnSignUp: false,
      expiresIn: VERIFY_LINK_SECONDS,
      sendVerificationEmail: async ({ user, token }) => {
        const mail = verificationEmail(user.name, `${baseUrl()}/verify-email?token=${token}`);
        await sendAccountEmail({ to: user.email, ...mail });
      },
    },
    socialProviders: { ...(google ? { google } : {}), ...(microsoft ? { microsoft } : {}) },
    databaseHooks: {
      // Signing in with Google or Microsoft proves who someone is, once. It is not a grant to act for them
      // afterwards: the tokens the provider hands over with the sign-in are thrown away, not kept. Reading and
      // sending mail is a separate consent, asked for by name when a mailbox is connected (src/lib/mail/microsoft.ts).
      account: {
        create: { before: async (account) => ({ data: withoutProviderTokens(account) }) },
        update: { before: async (account) => ({ data: withoutProviderTokens(account) }) },
      },
      user: {
        create: {
          // Which workspace a new account gets, and whether it owns one or waits: the application's rules.
          before: async (user) => {
            const { assignNewAccount } = await import("./accounts");
            const onPurpose = madeOnPurpose.get(user.email.toLowerCase());
            const given = await assignNewAccount({ name: user.name, role: onPurpose });
            // Trusted without a link: the very first account, one made on purpose, and one a provider vouches for (already true then).
            return { data: { ...user, email: user.email.toLowerCase(), workspaceId: given.workspaceId, role: given.role, emailVerified: user.emailVerified || given.trusted } };
          },
          after: async (user) => {
            const email = String(user.email).toLowerCase();
            const onPurpose = madeOnPurpose.delete(email);
            // Someone who signed up themselves is new to the product: their workspace starts with the first-run setup.
            if (!onPurpose) {
              const { markOnboardingPending } = await import("./accounts");
              await markOnboardingPending(String(user.workspaceId));
            }
          },
        },
      },
    },
    // Counted by address and by path, in the database, so the limit holds across processes. The forms have a
    // second, stricter count of their own (limits.ts).
    rateLimit: { enabled: process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test", window: 60, max: 30, customStorage: betterAuthLimitStorage },
    plugins: [nextCookies()],
  });
  return { auth, pool };
}

type Built = ReturnType<typeof build>;
const g = globalThis as unknown as { __radarAuth?: { key: string; built: Built } };

/** The one instance of this process, rebuilt when the settings it was made from change (tests do that). */
export function getAuth(): Built["auth"] {
  const key = [authDatabaseUrl(), process.env.AUTH_SECRET ?? "", process.env.APP_URL ?? "", process.env.GOOGLE_CLIENT_ID ?? "", process.env.MICROSOFT_CLIENT_ID ?? ""].join("|");
  if (g.__radarAuth?.key === key) return g.__radarAuth.built.auth;
  g.__radarAuth = { key, built: build() };
  return g.__radarAuth.built.auth;
}

/** Closes the sign-in's own connection (scripts and tests, before the process ends or the database changes). */
export async function closeAuth(): Promise<void> {
  g.__radarAuth = undefined;
  await closeAuthDb();
}

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const microsoftSignInConfigured = () => Boolean(process.env.MICROSOFT_CLIENT_ID && process.env.MICROSOFT_CLIENT_SECRET);
