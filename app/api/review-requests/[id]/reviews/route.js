import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import {
  ensureGuestEmailCommenter,
  submitReview,
  listReviewsForRequest,
  linkReviewProtocolComment,
  syncProtocolUsernameIfUnset,
  getReviewRequestById,
  getVideoById,
  checkVideoAccess,
  SCORE_DIMS,
} from "@/lib/db/repositories";
import { insertFeedbackProof, dispatchReviewCompletedForRequest } from "@/lib/db/platformRepositories";
import { buildFeedbackProofPayload, hashFeedbackProof } from "@/lib/rmv/proof";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { assertSameOriginMutation, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { resolveSingleCommentProtocolHandle } from "@/lib/commentProtocol/handleSync";

const scoresSchema = z.object(
  Object.fromEntries(SCORE_DIMS.map((d) => [d, z.number().int().min(1).max(5)])),
);

const timestampSchema = z.object({
  seconds: z.coerce.number().min(0).max(86_400),
  note: z.string().trim().min(1).max(400),
});

const postSchema = z.object({
  body: z.string().trim().min(10, "Comment must be at least 10 characters").max(12000),
  guestEmail: z.string().trim().email("Please enter a valid email address").max(254).optional(),
  guestDisplayName: z.string().trim().max(40).optional().default(""),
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
  protocolAuthorUsername: z.string().trim().max(40).optional().default(""),
});

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_rev_get", session.userId), 120, 60_000))) {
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
    const originCheck = assertSameOriginMutation(req);
    if (!originCheck.ok) return originCheck.response;
    if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_rev_guest_post"), 15, 60_000))) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }
  } else if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_rev_post", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const bodyParsed = await parseJsonBody(req, postSchema);
  if (!bodyParsed.ok) return bodyParsed.response;
  const parsed = bodyParsed.data;

  let reviewerUserId = session?.userId || "";
  const isGuestPost = !reviewerUserId;
  if (isGuestPost) {
    if (!parsed.guestEmail) {
      return NextResponse.json(
        { error: "Please enter your email address or sign in to post a comment.", requiresEmail: true },
        { status: 401 },
      );
    }
    const emailKey = `rmv_rev_guest_email:${parsed.guestEmail.toLowerCase()}`;
    if (!(await checkRateLimitAsync(emailKey, 8, 600_000))) {
      return NextResponse.json(
        { error: "Too many comments from this email recently. Please try again shortly." },
        { status: 429 },
      );
    }
  }

  // Validate review request existence, open status, and video access BEFORE creating any guest user
  // or making outbound Comment Protocol handle resolution requests.
  const { id } = await context.params;
  const requestRow = await getReviewRequestById(id);
  if (!requestRow) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }
  if (requestRow.status && requestRow.status !== "open") {
    return NextResponse.json({ error: "This review request is closed" }, { status: 400 });
  }
  const video = await getVideoById(requestRow.video_id || requestRow.videoId);
  if (video) {
    const jar = await cookies();
    const unlockCookieValue = jar.get(privateUnlockCookieName(video.id))?.value || "";
    const access = await checkVideoAccess({
      video,
      userId: reviewerUserId,
      isAdmin: session ? isRmvAdmin(session) : false,
      unlockCookieValue,
    });
    if (!access.allowed) {
      return NextResponse.json(
        { error: access.reason || "This private video requires an access code to review." },
        { status: 403 },
      );
    }
  }

  if (isGuestPost) {
    const resolvedGuestName =
      parsed.guestDisplayName ||
      (await resolveSingleCommentProtocolHandle({ email: parsed.guestEmail }));
    const { user } = await ensureGuestEmailCommenter(parsed.guestEmail, resolvedGuestName);
    reviewerUserId = user.id;
  }

  const result = await submitReview({
    requestId: id,
    reviewerUserId,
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
      reviewerUserId,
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
    { ok: true, reviewCount: result.reviewCount, reviewId: result.reviewId, guestCommenter: isGuestPost },
    { status: 201 },
  );
}

/** Link a Comment Protocol comment ID to a just-saved review (prevents orphaned protocol comments). */
export async function PATCH(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_rev_patch", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const bodyParsed = await parseJsonBody(req, patchSchema);
  if (!bodyParsed.ok) return bodyParsed.response;
  const { reviewId, protocolCommentId, protocolCid, protocolAuthorUsername } = bodyParsed.data;

  const linked = await linkReviewProtocolComment(reviewId, session.userId, {
    protocolCommentId,
    protocolCid,
  });
  if (!linked) {
    return NextResponse.json({ error: "Review not found" }, { status: 404 });
  }
  if (protocolAuthorUsername) {
    await syncProtocolUsernameIfUnset(session.userId, protocolAuthorUsername);
  }
  return NextResponse.json({ ok: true });
}
