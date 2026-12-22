/**
 * The request guard. Every request passes here before any page, action or API
 * route runs. Without a validly signed session cookie only the public pages
 * can be read; a signed-in member (an account without a workspace yet) is kept
 * to the welcome page. The session is asked of the database here, on every request: a cookie that was made
 * up, or whose session has ended, opens nothing. The pages check again where they are rendered.
 */
import "@/lib/request-workspace";
import { NextResponse, type NextRequest } from "next/server";
import { userOfRequest } from "@/lib/auth";

/** Readable by anyone. The landing page is "/"; signing in and up post to their own pages. */
const PUBLIC = new Set(["/", "/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/auth/done", "/auth/failed", "/auth/google", "/auth/google/callback", "/auth/microsoft", "/auth/microsoft/callback", "/privacy", "/terms", "/acceptable-use"]);
/** Pages for signing in: someone already signed in is sent on. */
const SIGN_IN = new Set(["/login", "/signup", "/forgot-password", "/reset-password", "/verify-email", "/auth/done", "/auth/failed", "/auth/google", "/auth/google/callback", "/auth/microsoft", "/auth/microsoft/callback"]);
/** The legal documents: readable by everyone, signed in or not. */
const LEGAL = new Set(["/privacy", "/terms", "/acceptable-use"]);
/** What a member may open. */
const MEMBER = new Set(["/welcome"]);

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const user = await userOfRequest(req.headers);
  const token = user ? { role: user.role } : null;
  const reading = req.method === "GET" || req.method === "HEAD";
  const headers = new Headers(req.headers);
  headers.set("x-pathname", pathname);
  const pass = () => NextResponse.next({ request: { headers } });
  const to = (path: string) => NextResponse.redirect(new URL(path, req.url), reading ? 307 : 303);

  // The sign-in pages are always let through: a cookie can outlive its session (signed out elsewhere, expired, the
  // account removed), and sending such a visitor away from "Sign in" would leave them with no way back in. The
  // pages themselves send on someone who really is signed in.
  // An unsubscribe link is for whoever holds it, signed in or not, by its own signed token (src/app/u/[token]/route.ts).
  if (pathname.startsWith("/u/")) return pass();
  // Events from the payment provider carry a signature instead of a session (src/app/api/billing/webhook/route.ts).
  if (pathname === "/api/billing/webhook") return pass();
  if (token && SIGN_IN.has(pathname)) return pass();
  if (token?.role === "owner") return pass();
  if (token?.role === "member") return MEMBER.has(pathname) || LEGAL.has(pathname) ? pass() : to("/welcome");
  // Not signed in: the landing page can only be read; the sign-in and sign-up pages also take their own form.
  if (pathname === "/") return reading ? pass() : to("/login");
  if (PUBLIC.has(pathname)) return pass();
  return to(reading ? `/login?next=${encodeURIComponent(pathname)}` : "/login");
}

export const config = {
  // Everything except the framework's own files and the icons.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|icon.png|apple-icon.png).*)"],
};
