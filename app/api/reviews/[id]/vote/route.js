import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  checkVideoAccess,
  getVideoForReviewId,
  toggleReviewVote,
} from "@/lib/db/repositories";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Sign in to upvote comments" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_rev_vote", session.userId), 90, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const video = await getVideoForReviewId(id);
  if (video) {
    const jar = await cookies();
    const unlockCookieValue = jar.get(privateUnlockCookieName(video.id))?.value || "";
    const access = await checkVideoAccess({
      video,
      userId: session.userId,
      isAdmin: isRmvAdmin(session.privyUserId),
      unlockCookieValue,
    });
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.reason || "This private video requires an access code to vote." },
        { status: 403 },
      );
    }
  }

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
