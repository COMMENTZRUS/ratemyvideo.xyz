import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getGenreInsight } from "@/lib/rmv/genreInsights";

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_genre:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const category = searchParams.get("category") || "youtube";
  const insight = getGenreInsight(category);
  return NextResponse.json({ category, insight, note: "Static playbook until aggregate dataset is wired." });
}
