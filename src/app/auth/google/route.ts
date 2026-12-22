/** Starts "Continue with Google": sends the browser to Google. */
import { NextResponse, type NextRequest } from "next/server";
import { googleConfigured } from "@/lib/auth/better";
import { startSocial } from "@/lib/auth/social";
import { siteOrigin } from "@/lib/mail/microsoft";

export async function GET(req: NextRequest) {
  const origin = siteOrigin(req);
  if (!googleConfigured()) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("Signing in with Google is not set up yet. Use your email and password for now.")}`, origin));
  return startSocial("google", req, origin);
}
