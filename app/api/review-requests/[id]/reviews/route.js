import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { submitReview, listReviewsForRequest, SCORE_DIMS } from "@/lib/db/repositories";
import { insertFeedbackProof, dispatchReviewCompletedForRequest } from "@/lib/db/platformRepositories";
import { buildFeedbackProofPayload, hashFeedbackProof } from "@/lib/rmv/proof";
import { checkRateLimit } from "@/lib/security/rateLimit";

const scoresSchema = z.object(
  Object.fromEntries(SCORE_DIMS.map((d) => [d, z.number().int().min(1).max(5)])),
);

const postSchema = z.object({
  body: z.string().min(10).max(12000),
  scores: scoresSchema.optional(),
  keepWatching: z.enum(["yes", "maybe", "no"]).optional().default("maybe"),
  protocolCommentId: z.string().optional().default(""),
  protocolCid: z.string().optional().default(""),
});

export async function GET(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_rev_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rows = await listReviewsForRequest(id, session.userId);
  if (rows === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ reviews: rows });
}

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_rev_post:${ip}`, 80, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = postSchema.parse(await req.json());
  const result = await submitReview({
    requestId: id,
    reviewerUserId: session.userId,
    body: parsed.body,
    scores: parsed.scores,
    keepWatching: parsed.keepWatching,
    protocolCommentId: parsed.protocolCommentId,
    protocolCid: parsed.protocolCid,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  if (result.reviewId) {
    const createdAt = new Date().toISOString();
    const proofPayload = buildFeedbackProofPayload({
      reviewId: result.reviewId,
      reviewerUserId: session.userId,
      body: parsed.body,
      scores: parsed.scores,
      keepWatching: parsed.keepWatching,
      createdAt,
    });
    const contentHash = hashFeedbackProof(proofPayload);
    await insertFeedbackProof({
      reviewId: result.reviewId,
      contentHash,
      attestation: { ...proofPayload, algorithm: "sha256" },
    });
    void dispatchReviewCompletedForRequest(id, {
      reviewId: result.reviewId,
      reviewCount: result.reviewCount,
    });
  }
  return NextResponse.json({ ok: true, reviewCount: result.reviewCount, reviewId: result.reviewId });
}
