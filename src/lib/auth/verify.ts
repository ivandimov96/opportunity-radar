/**
 * Confirming that an address belongs to the person who signed up with it: a link sent to that address, good
 * for a day. The link and its secret are Better Auth's (./better.ts); the email is the product's own and goes
 * out only while the product sends its own emails (account-emails.ts).
 */
import { eq } from "drizzle-orm";
import { unstable_rethrow } from "next/navigation";
import { firstRow } from "@/db/client";
import { authDb } from "./db";
import { runUnscoped } from "@/db/scope";
import { users } from "@/db/schema";
import { accountEmailsOn } from "./account-emails";
import { getAuth } from "./better";

/** Sends the link to an account that has not confirmed its address yet. Returns whether an email was handed over. */
export async function sendVerification(userId: string, _origin?: string): Promise<boolean> {
  if (!accountEmailsOn()) return false;
  const db = authDb();
  const user = await runUnscoped(() => db.select({ email: users.email, verified: users.emailVerified }).from(users).where(eq(users.id, userId)).then(firstRow));
  if (!user || user.verified) return false;
  try {
    await getAuth().api.sendVerificationEmail({ body: { email: user.email } });
    return true;
  } catch (err) {
    unstable_rethrow(err);
    console.warn("[auth] the confirmation email could not be sent:", err instanceof Error ? err.message : err);
    return false;
  }
}

/** The address a link was made for, read from the link itself. Only to be believed after the link was accepted. */
function addressIn(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { email?: unknown };
    return typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Uses a link: the account it was sent to is confirmed. Returns that account's email, or null when the link does not work (unknown, changed, too old). */
export async function verifyEmail(secret: string): Promise<string | null> {
  if (!secret || secret.length > 2000) return null;
  try {
    await getAuth().api.verifyEmail({ query: { token: secret } });
  } catch (err) {
    unstable_rethrow(err);
    return null;
  }
  return addressIn(secret);
}
