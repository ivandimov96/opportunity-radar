"use server";
/**
 * Signing up, in and out. These are the only actions a visitor can use.
 * Attempts are limited per email address and per network address, counted in the
 * database so the limit holds across processes (src/lib/auth/limits.ts); the
 * answer to a wrong email and to a wrong password is the same.
 */
import { forgetWorkspaceOfRequest } from "@/lib/request-workspace";
import { forgetForm, rememberForm } from "./form-memory";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requestPasswordReset, resetPassword } from "@/lib/auth/reset";
import { siteOrigin } from "@/lib/mail/microsoft";
import { changePassword, checkLogin, createUser, currentUser, endSession, landingAfterSignIn, mustConfirmEmail, normalizeEmail, startSession } from "@/lib/auth";
import { sendVerification } from "@/lib/auth/verify";
import { forgetTries, networkAddressOf, tooMany, type SignInLimit } from "@/lib/auth/limits";

/** One try by this address or account, and one by the network address it came from: true when either is one too many. */
async function tooManyTries(kind: SignInLimit, subject: string): Promise<boolean> {
  const from = networkAddressOf(await headers());
  const [byNetwork, bySubject] = [from ? await tooMany("network", from) : false, await tooMany(kind, subject)];
  return byNetwork || bySubject;
}
// Where someone lands is decided here, at the moment of signing in (`landingAfterSignIn`), so a new account
// goes to its first-run setup directly: a page must not send them there while it is already being drawn.
const text = (fd: FormData, k: string) => (fd.get(k)?.toString() ?? "").slice(0, 300);
/** Only a path inside this app may be returned to after signing in. */
const safeNext = (next: string) => (next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") && !next.startsWith("/signup") ? next : "/");
/**
 * Back to a form with the reason. What was typed travels in a cookie of this browser (form-memory.ts), not in
 * the address of the page: only the reason and, for signing in, where to go afterwards are in the URL.
 */
async function back(page: string, error: string, email: string, next = "", first = "", last = ""): Promise<string> {
  await rememberForm({ email, first, last });
  return `${page}?error=${encodeURIComponent(error)}${next ? `&next=${encodeURIComponent(next)}` : ""}`;
}

/** The site's own address, for the links put into emails. */
const origin = async () => siteOrigin({ headers: await headers(), nextUrl: { protocol: "http:", origin: "http://localhost:3000" } });

export async function loginAction(fd: FormData) {
  const email = normalizeEmail(text(fd, "email"));
  const next = text(fd, "next");
  if (await tooManyTries("login", email)) redirect(await back("/login", "Too many attempts. Wait ten minutes and try again.", email, next));
  const user = await checkLogin(email, text(fd, "password"));
  if (!user) redirect(await back("/login", "The email or the password is not right.", email, next));
  await forgetTries("login", email);
  await forgetForm();
  await startSession(user);
  redirect(await landingAfterSignIn(user, safeNext(next)));
}

export async function signupAction(fd: FormData) {
  const email = normalizeEmail(text(fd, "email"));
  // Asked for in two parts, kept as one name ("First Last"), which is what the rest of the product shows.
  const first = text(fd, "firstName").trim().replace(/\s+/g, " ").slice(0, 40);
  const last = text(fd, "lastName").trim().replace(/\s+/g, " ").slice(0, 40);
  if (await tooManyTries("signup", email)) redirect(await back("/signup", "Too many attempts. Wait ten minutes and try again.", email, "", first, last));
  if (!first || !last) redirect(await back("/signup", "Enter your first name and your last name.", email, "", first, last));
  const res = await createUser({ email, password: text(fd, "password"), name: `${first} ${last}` });
  // What was typed comes back with the reason, so only the password is typed again.
  if (!res.ok) redirect(await back("/signup", res.error, email, "", first, last));
  await startSession(res.user);
  // The link that confirms the address goes out at once; the page they land on says so.
  if (mustConfirmEmail(res.user)) await sendVerification(res.user.id, await origin()).catch((err) => console.warn("[auth] the confirmation email could not be sent", err instanceof Error ? err.message : err));
  redirect(await landingAfterSignIn(res.user));
}

export async function logoutAction() {
  // What this browser remembered of the session goes with it: the workspace looked up for it, and anything typed into a form.
  forgetWorkspaceOfRequest(await headers());
  await forgetForm();
  await endSession();
  redirect("/");
}

/** "Forgot your password?": sends the link when the address has an account. The page that follows says the same either way. */
export async function requestResetAction(fd: FormData) {
  const email = normalizeEmail(text(fd, "email"));
  if (await tooManyTries("reset", email)) redirect(await back("/forgot-password", "Too many attempts. Wait ten minutes and try again.", email));
  await requestPasswordReset(email, await origin()).catch((err) => console.warn("[auth] the password email could not be sent", err instanceof Error ? err.message : err));
  await rememberForm({ email });
  redirect("/forgot-password?sent=1");
}

/** The link from the email: sets the new password, signs the account out everywhere else and in here. */
export async function resetPasswordAction(fd: FormData) {
  const token = text(fd, "token");
  const res = await resetPassword(token, text(fd, "password"));
  if (!res.ok) redirect(`/reset-password?token=${encodeURIComponent(token)}&error=${encodeURIComponent(res.error)}`);
  const user = await checkLogin(res.email, text(fd, "password"));
  if (!user) redirect("/login");
  await forgetTries("login", res.email);
  await startSession(user);
  redirect(await landingAfterSignIn(user));
}

/** "Send the link again", on the page a not yet confirmed account waits on. */
export async function resendVerificationAction() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (!mustConfirmEmail(user)) redirect(await landingAfterSignIn(user));
  if (await tooMany("verify", user.id)) redirect(`/verify-email?error=${encodeURIComponent("Too many attempts. Wait ten minutes and try again.")}`);
  const sent = await sendVerification(user.id, await origin()).catch(() => false);
  redirect(sent ? "/verify-email?sent=1" : `/verify-email?error=${encodeURIComponent("The email could not be sent just now. Try again in a few minutes.")}`);
}

/** A new password, from inside the account. */
export async function changePasswordAction(fd: FormData) {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (await tooMany("password", user.id)) redirect(`/account?error=${encodeURIComponent("Too many attempts. Wait ten minutes and try again.")}#change-password`);
  const problem = await changePassword(user, text(fd, "currentPassword"), text(fd, "password"));
  redirect(problem ? `/account?error=${encodeURIComponent(problem)}#change-password` : `/account?ok=${encodeURIComponent("Your password is changed. Other devices were signed out.")}`);
}
