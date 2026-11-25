import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createFeedbackNftStub } from "@/lib/db/platformRepositories";
import { parsePublicKey } from "@/lib/solana/config.js";

const postSchema = z.object({
  reviewId: z.string().trim().min(1),
  reviewerWallet: z.string().trim().max(128).optional().default(""),
});

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_nft", session.userId), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  if (body.reviewerWallet && !parsePublicKey(body.reviewerWallet)) {
    return NextResponse.json({ error: "Invalid Solana wallet address" }, { status: 400 });
  }
  const result = await createFeedbackNftStub({
    reviewId: body.reviewId,
    requesterUserId: session.userId,
    reviewerWallet: body.reviewerWallet,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
