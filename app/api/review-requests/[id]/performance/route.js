import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { listReviewsForRequest } from "@/lib/db/repositories";
import { buildPerformancePrediction } from "@/lib/db/platformRepositories";

export async function GET(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_perf:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const reviews = await listReviewsForRequest(id, session.userId);
  if (reviews === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const prediction = buildPerformancePrediction(reviews);
  return NextResponse.json({ requestId: id, prediction });
}
