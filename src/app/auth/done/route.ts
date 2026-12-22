/** After a sign-in through Google or Microsoft: the person is signed in; this decides where they land. */
import { NextResponse, type NextRequest } from "next/server";
import { currentUser, landingAfterSignIn, startSession } from "@/lib/auth";
import { siteOrigin } from "@/lib/mail/microsoft";

export async function GET(req: NextRequest) {
  const origin = siteOrigin(req);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent("The sign-in did not work. Please try again.")}`, origin));
  await startSession(user);
  return NextResponse.redirect(new URL(await landingAfterSignIn(user), origin));
}
