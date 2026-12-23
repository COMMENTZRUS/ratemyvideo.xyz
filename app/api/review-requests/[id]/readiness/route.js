import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { listReviewsForRequest } from "@/lib/db/repositories";
import { computeVideoReadiness } from "@/lib/rmv/readiness";

export async function GET(req, context) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_rd_get", session?.userId || ""),
    120,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const reviews = await listReviewsForRequest(id, session.userId);
  if (reviews === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const readiness = computeVideoReadiness(reviews);
  return NextResponse.json({ requestId: id, readiness });
}
