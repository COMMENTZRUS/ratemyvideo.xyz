import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { listPublicVideos } from "@/lib/db/platformRepositories";

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_disc_v"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit") || "40");
  const videos = await listPublicVideos(limit);
  return NextResponse.json(
    { videos },
    { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } },
  );
}
