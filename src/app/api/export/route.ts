import { currentUser } from "@/lib/auth";
import { exportBusinessesCsv, exportSearchCsv } from "@/lib/queries";
import { tooOften } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** CSV export: every business, or everything collected for one search (?searchId=). */
export async function GET(req: Request) {
  // Asked again here, whatever the request guard decided: nothing is answered to someone who is not signed in.
  const user = await currentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  // Only an owner's workspace opens (as on every page), and a file is not asked for over and over.
  if (user.role !== "owner") return new Response("Forbidden", { status: 403 });
  if (await tooOften(user.id, "export")) return new Response("Too many downloads in a short time. Try again in a minute.", { status: 429, headers: { "Retry-After": "60" } });
  const searchId = new URL(req.url).searchParams.get("searchId");
  const date = new Date().toISOString().slice(0, 10);
  if (searchId) {
    const out = await exportSearchCsv(searchId);
    if (!out) return new Response("Search not found", { status: 404 });
    const slug = out.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 60) || "search";
    return new Response(out.csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${slug}-${date}.csv"` } });
  }
  const csv = await exportBusinessesCsv();
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="businesses-${date}.csv"` } });
}
