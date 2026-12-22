/**
 * Choosing a new password when the old one is forgotten. A link is sent to the account's own address; it
 * works once and for an hour, and using it signs the account out everywhere. Whether an address has an
 * account is never said: the answer is the same either way.
 *
 * The link, its secret and the new password are Better Auth's (./better.ts). The email is sent from the
 * product's own sender, and only when the operator switched account emails on (ACCOUNT_EMAILS=on, or a sender
 * of its own): until then nothing is sent and the page says so.
 */
import { and, eq, gt, lt } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";
import { firstRow } from "@/db/client";
import { authDb } from "./db";
import { runUnscoped } from "@/db/scope";
import { authAccounts, authVerifications, users } from "@/db/schema";
import { accountEmailsOn } from "./account-emails";
import { getAuth } from "./better";
import { normalizeEmail, passwordProblem } from "./index";

export { accountEmailsOn };

/** Links one account may ask for within an hour: more are quietly not sent. */
export const LINKS_PER_HOUR = 3;

/** The account a link's secret belongs to while it still works (known, unused, not older than an hour); null otherwise. */
async function accountOfLink(secret: string): Promise<{ id: string; email: string } | null> {
  if (!secret || secret.length > 200) return null;
  // Asked of Better Auth itself: only a hash of the secret is stored, and it knows how it was made.
  const ctx = await getAuth().$context;
  const proof = await ctx.internalAdapter.findVerificationValue(`reset-password:${secret}`);
  if (!proof || new Date(proof.expiresAt).getTime() <= Date.now()) return null;
  const db = authDb();
  return (await runUnscoped(() => db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, proof.value)).then(firstRow))) ?? null;
}

/** The reset links of one account that are still on file: each carries the account's id as its value. */
const linksOf = (userId: string) => and(eq(authVerifications.value, userId));

/**
 * Sends a reset link to the address when it has an account with a password. Returns whether an email went
 * out; the caller shows the same page either way.
 */
export async function requestPasswordReset(emailRaw: string, _origin?: string): Promise<boolean> {
  if (!accountEmailsOn()) return false;
  const email = normalizeEmail(emailRaw);
  const db = authDb();
  // An account that signs in with Google or Microsoft has no password to reset.
  const withPassword = await runUnscoped(() =>
    db.select({ id: users.id }).from(users).innerJoin(authAccounts, eq(authAccounts.userId, users.id)).where(and(eq(users.email, email), eq(authAccounts.providerId, "credential"))).then(firstRow),
  );
  if (!withPassword) return false;
  // Links that stopped working a day ago or more are of no use to anyone.
  await runUnscoped(() => db.delete(authVerifications).where(lt(authVerifications.expiresAt, new Date(Date.now() - 86_400_000).toISOString())));
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  const recent = await runUnscoped(() => db.select({ id: authVerifications.id }).from(authVerifications).where(and(linksOf(withPassword.id), gt(authVerifications.createdAt, hourAgo))));
  if (recent.length >= LINKS_PER_HOUR) return false;
  try {
    await getAuth().api.requestPasswordReset({ body: { email } });
    return true;
  } catch (err) {
    unstable_rethrow(err);
    console.warn("[auth] the password email could not be sent:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** Whether a link's secret still opens the page: known, unused and not older than an hour. */
export async function resetLinkValid(secret: string): Promise<boolean> {
  return (await accountOfLink(secret)) !== null;
}

/** Sets the new password with a valid link. The link is used up by it, and every session of the account ends. */
export async function resetPassword(secret: string, password: string): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const problem = passwordProblem(password);
  if (problem) return { ok: false, error: problem };
  const account = await accountOfLink(secret);
  if (!account) return { ok: false, error: "This link no longer works. Ask for a new one." };
  try {
    await getAuth().api.resetPassword({ body: { newPassword: password, token: secret } });
    // Using one link ends the others that were sent to the same account. And a link that reached their
    // mailbox shows the address is theirs: nothing more to confirm.
    const db = authDb();
    await runUnscoped(async () => {
      await db.delete(authVerifications).where(linksOf(account.id));
      await db.update(users).set({ emailVerified: true }).where(eq(users.id, account.id));
    });
    return { ok: true, email: account.email };
  } catch (err) {
    unstable_rethrow(err);
    return { ok: false, error: "This link no longer works. Ask for a new one." };
  }
}
