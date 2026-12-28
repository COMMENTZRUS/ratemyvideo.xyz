import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  getCachedReviewSummary,
  listReviewsForRequest,
  saveCachedReviewSummary,
} from "@/lib/db/repositories";
import { summarizeReviewSet } from "@/lib/rmv/summarize";

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_sum_get", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const reviews = await listReviewsForRequest(id, session.userId);
  if (reviews === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const refresh = req.nextUrl.searchParams.get("refresh") === "true";
  if (!refresh && reviews.length > 0) {
    const cached = await getCachedReviewSummary(id, reviews.length);
    if (cached) {
      return NextResponse.json({
        requestId: id,
        reviewCount: reviews.length,
        cached: true,
        summary: cached,
      });
    }
  }

  const summary = await summarizeReviewSet(
    reviews.map((r) => ({
      body: r.body,
      scores: r.scores,
      keep_watching: r.keep_watching,
    })),
  );

  if (reviews.length > 0) {
    await saveCachedReviewSummary(id, reviews.length, summary).catch(() => {});
  }

  return NextResponse.json({
    requestId: id,
    reviewCount: reviews.length,
    cached: false,
    summary,
  });
}
