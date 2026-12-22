import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { toggleReviewVote } from "@/lib/db/repositories";

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Sign in to upvote comments" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_rev_vote", session.userId), 90, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const result = await toggleReviewVote({ reviewId: id, userId: session.userId });
  if (!result.ok) {
    return NextResponse.json({ error: result.error || "Could not toggle upvote" }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    upvoted: result.upvoted,
    upvoteCount: result.upvoteCount,
  });
}
