import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import {
  submitReview,
  listReviewsForRequest,
  linkReviewProtocolComment,
  getReviewRequestById,
  getVideoById,
  checkVideoAccess,
  SCORE_DIMS,
} from "@/lib/db/repositories";
import { insertFeedbackProof, dispatchReviewCompletedForRequest } from "@/lib/db/platformRepositories";
import { buildFeedbackProofPayload, hashFeedbackProof } from "@/lib/rmv/proof";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";

const scoresSchema = z.object(
  Object.fromEntries(SCORE_DIMS.map((d) => [d, z.number().int().min(1).max(5)])),
);

const timestampSchema = z.object({
  seconds: z.coerce.number().min(0).max(86_400),
  note: z.string().trim().min(1).max(400),
});

const postSchema = z.object({
  body: z.string().trim().min(10, "Review must be at least 10 characters").max(12000),
  scores: scoresSchema.optional(),
  keepWatching: z.enum(["yes", "maybe", "no"]).optional().default("maybe"),
  timestamps: z.array(timestampSchema).max(30).optional().default([]),
  protocolCommentId: z.string().max(200).optional().default(""),
  protocolCid: z.string().max(200).optional().default(""),
});

const patchSchema = z.object({
  reviewId: z.string().min(1).max(100),
  protocolCommentId: z.string().min(1).max(200),
  protocolCid: z.string().max(200).optional().default(""),
});

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_rev_get", session.userId), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const rows = await listReviewsForRequest(id, session.userId);
  if (rows === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ reviews: rows });
}

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_rev_post", session.userId), 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const requestRow = await getReviewRequestById(id);
  if (requestRow) {
    const video = await getVideoById(requestRow.video_id || requestRow.videoId);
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
          { error: access.reason || "This private video requires an access code to review." },
          { status: 403 },
        );
      }
    }
  }

  const bodyParsed = await parseJsonBody(req, postSchema);
  if (!bodyParsed.ok) return bodyParsed.response;
  const parsed = bodyParsed.data;

  const result = await submitReview({
    requestId: id,
    reviewerUserId: session.userId,
    body: parsed.body,
    scores: parsed.scores,
    keepWatching: parsed.keepWatching,
    timestamps: parsed.timestamps,
    protocolCommentId: parsed.protocolCommentId,
    protocolCid: parsed.protocolCid,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  if (result.reviewId) {
    const proofPayload = buildFeedbackProofPayload({
      reviewId: result.reviewId,
      reviewerUserId: session.userId,
      body: parsed.body,
      scores: result.scores,
      keepWatching: result.keepWatching,
      createdAt: result.createdAt,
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
  return NextResponse.json(
    { ok: true, reviewCount: result.reviewCount, reviewId: result.reviewId },
    { status: 201 },
  );
}

/** Link a Comment Protocol comment ID to a just-saved review (prevents orphaned protocol comments). */
export async function PATCH(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_rev_patch", session.userId), 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const bodyParsed = await parseJsonBody(req, patchSchema);
  if (!bodyParsed.ok) return bodyParsed.response;
  const { reviewId, protocolCommentId, protocolCid } = bodyParsed.data;

  const linked = await linkReviewProtocolComment(reviewId, session.userId, {
    protocolCommentId,
    protocolCid,
  });
  if (!linked) {
    return NextResponse.json({ error: "Review not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
