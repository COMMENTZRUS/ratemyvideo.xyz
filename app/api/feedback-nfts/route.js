import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createFeedbackNftStub } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  reviewId: z.string().min(1),
  reviewerWallet: z.string().optional().default(""),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_nft:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createFeedbackNftStub({
    reviewId: body.reviewId,
    requesterUserId: session.userId,
    reviewerWallet: body.reviewerWallet,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
