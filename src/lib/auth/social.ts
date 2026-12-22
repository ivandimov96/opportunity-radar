/**
 * "Continue with Google" and "Continue with Microsoft". The exchange with the provider is Better Auth's
 * (./better.ts). The addresses the browser is sent back to stay the ones registered with Google and Microsoft
 * (/auth/google/callback, /auth/microsoft/callback): the routes there hand the request to Better Auth.
 *
 * An account is tied to the provider's own id for the person. An address that already has an account made
 * another way is refused, not opened.
 */
import { NextResponse } from "next/server";
import { getAuth } from "./better";

export type SocialProvider = "google" | "microsoft";
const NAME: Record<SocialProvider, string> = { google: "Google", microsoft: "Microsoft" };

/** Why a sign-in through a provider did not work, in words for the person. */
export function socialFailure(code: string | null | undefined): string {
  const c = (code ?? "").toLowerCase();
  if (/account_not_linked|email_doesn.?t_match|account_already_linked/.test(c)) return "An account with this email already exists. Sign in the way you created it.";
  if (/access_denied|user_cancel|consent_required/.test(c)) return "The sign-in was cancelled.";
  if (/email_not_found|unable_to_get_user_info|user_info_is_missing/.test(c)) return "That account has no email address we could read.";
  if (/signup_disabled/.test(c)) return "New accounts cannot be created that way at the moment.";
  return "The sign-in did not work. Please try again.";
}

/** Sends the browser to the provider, with the one-time state Better Auth checks on the way back. */
export async function startSocial(provider: SocialProvider, req: Request, origin: string): Promise<Response> {
  const fail = (message: string) => NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(message)}`, origin));
  try {
    const res = await getAuth().api.signInSocial({ body: { provider, callbackURL: "/auth/done", newUserCallbackURL: "/auth/done", errorCallbackURL: "/auth/failed" }, headers: req.headers, asResponse: true });
    const { url } = (await res.json()) as { url?: string };
    if (!url) return fail(`The ${NAME[provider]} sign-in could not be started. Please try again.`);
    const out = NextResponse.redirect(url);
    for (const cookie of res.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
    return out;
  } catch (err) {
    console.warn(`[auth] the ${NAME[provider]} sign-in could not be started:`, err instanceof Error ? err.message : err);
    return fail(`The ${NAME[provider]} sign-in could not be started. Please try again.`);
  }
}

/** The provider sent the browser back: Better Auth checks the state, finds or creates the account and signs it in. */
export async function finishSocial(provider: SocialProvider, req: Request, origin: string): Promise<Response> {
  const url = new URL(req.url);
  const target = new URL(`/api/auth/callback/${provider}${url.search}`, origin);
  try {
    return await getAuth().handler(new Request(target, { method: "GET", headers: req.headers }));
  } catch (err) {
    console.warn(`[auth] the ${NAME[provider]} sign-in failed:`, err instanceof Error ? err.message : err);
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(socialFailure(null))}`, origin));
  }
}
