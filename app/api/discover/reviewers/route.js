import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { listReviewerLeaderboard } from "@/lib/db/platformRepositories";

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_disc_r"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit") || "30");
  const reviewers = await listReviewerLeaderboard(limit);
  return NextResponse.json(
    { reviewers },
    { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } },
  );
}
