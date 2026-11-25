import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import { createBounty } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  amountCents: z.coerce.number().int().min(100, "Minimum bounty is $1.00 (100 cents)").max(1_000_000_000),
  minTopPercentile: z.coerce.number().int().min(1).max(100).optional().default(10),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_bty", session.userId), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const result = await createBounty({
    creatorUserId: session.userId,
    reviewRequestId: id,
    amountCents: body.amountCents,
    minTopPercentile: body.minTopPercentile,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
