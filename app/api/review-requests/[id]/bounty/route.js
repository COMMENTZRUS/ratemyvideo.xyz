import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getReviewRequestById } from "@/lib/db/repositories";
import { createBounty } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  amountCents: z.coerce.number().int().min(0).max(1_000_000_000),
  minTopPercentile: z.coerce.number().int().min(1).max(50).optional().default(10),
});

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_bty:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createBounty({
    creatorUserId: session.userId,
    reviewRequestId: id,
    amountCents: body.amountCents,
    minTopPercentile: body.minTopPercentile,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({
    ...result,
    disclaimer: "Bounty is recorded only — wire payments / escrow (e.g. Privy) not connected in this build.",
  });
}
