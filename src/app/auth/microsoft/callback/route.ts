/** Microsoft sends the browser back here: the address registered with Microsoft. Better Auth takes it from here. */
import { NextResponse, type NextRequest } from "next/server";
import { microsoftSignInConfigured } from "@/lib/auth/better";
import { finishSocial } from "@/lib/auth/social";
import { siteOrigin } from "@/lib/mail/microsoft";

export async function GET(req: NextRequest) {
  const origin = siteOrigin(req);
  if (!microsoftSignInConfigured()) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("Signing in with Microsoft is not set up yet.")}`, origin));
  return finishSocial("microsoft", req, origin);
}
