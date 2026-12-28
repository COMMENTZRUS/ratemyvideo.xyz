import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { saveCreatorReviewRanking } from "@/lib/db/settlementRepositories";

export async function PUT(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_ranking", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let body = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const orderedReviewIds = Array.isArray(body?.orderedReviewIds) ? body.orderedReviewIds : [];
  if (!orderedReviewIds.length || orderedReviewIds.length > 500) {
    return NextResponse.json(
      { error: "orderedReviewIds must be a non-empty array of review IDs" },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  const result = await saveCreatorReviewRanking({
    creatorUserId: session.userId,
    reviewRequestId: id,
    orderedReviewIds,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
