/** A sign-in through Google or Microsoft that did not work: back to the sign-in page, with the reason in plain words. */
import { NextResponse, type NextRequest } from "next/server";
import { socialFailure } from "@/lib/auth/social";
import { siteOrigin } from "@/lib/mail/microsoft";

export async function GET(req: NextRequest) {
  return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(socialFailure(req.nextUrl.searchParams.get("error")))}`, siteOrigin(req)));
}
