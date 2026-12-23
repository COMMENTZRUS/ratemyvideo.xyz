import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getReviewById } from "@/lib/db/platformRepositories";
import { getReviewRequestById } from "@/lib/db/repositories";
import { scoreReviewQuality } from "@/lib/rmv/reviewQuality";

export async function GET(req, context) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_rqly", session?.userId || ""),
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
  const rev = await getReviewById(id);
  if (!rev) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const rid = rev.request_id || rev.requestId;
  const rr = await getReviewRequestById(rid);
  const owner = rr?.user_id || rr?.userId;
  const reviewer = rev.reviewer_user_id || rev.reviewerUserId;
  if (reviewer !== session.userId && owner !== session.userId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  let sc = rev.scores;
  if (typeof sc === "string") {
    try {
      sc = JSON.parse(sc);
    } catch {
      sc = {};
    }
  }
  if (!sc || typeof sc !== "object") sc = {};
  const q = scoreReviewQuality({ body: rev.body, scores: sc });
  return NextResponse.json({ reviewId: id, ...q, note: "Heuristic only — not Sybil-resistant." });
}
