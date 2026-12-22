/** Starts "Continue with Microsoft": sends the browser to Microsoft. */
import { NextResponse, type NextRequest } from "next/server";
import { microsoftSignInConfigured } from "@/lib/auth/better";
import { startSocial } from "@/lib/auth/social";
import { siteOrigin } from "@/lib/mail/microsoft";

export async function GET(req: NextRequest) {
  const origin = siteOrigin(req);
  if (!microsoftSignInConfigured()) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("Signing in with Microsoft is not set up yet. Use your email and password for now.")}`, origin));
  return startSocial("microsoft", req, origin);
}
