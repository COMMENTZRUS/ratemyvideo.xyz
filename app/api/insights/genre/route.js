import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getGenreInsight } from "@/lib/rmv/genreInsights";

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_genre"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const category = searchParams.get("category") || "youtube";
  const insight = getGenreInsight(category);
  return NextResponse.json(
    { category, insight, note: "Static playbook until aggregate dataset is wired." },
    { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } },
  );
}
