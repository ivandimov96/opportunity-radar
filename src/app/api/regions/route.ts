import { currentUser } from "@/lib/auth";
import { NextResponse } from "next/server";
import { listRegions } from "@/lib/geo/world";

/** First-level regions of a country for the search form: /api/regions?country=DE (bundled GeoNames data). */
export async function GET(req: Request) {
  // Asked again here, whatever the request guard decided: nothing is answered to someone who is not signed in.
  if (!(await currentUser())) return new Response("Unauthorized", { status: 401 });
  const url = new URL(req.url);
  const country = url.searchParams.get("country") ?? "";
  const regions = country ? listRegions(country).map((r) => ({ code: r.code, name: r.name })) : [];
  return NextResponse.json({ regions }, { headers: { "Cache-Control": "private, max-age=86400" } });
}
