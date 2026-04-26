import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { listReviewerLeaderboard } from "@/lib/db/platformRepositories";

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_disc_r:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit") || "30");
  const reviewers = await listReviewerLeaderboard(limit);
  return NextResponse.json({ reviewers });
}
