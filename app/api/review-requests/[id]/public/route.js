import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  checkVideoAccess,
  listPublicReviewsForRequest,
  getReviewRequestById,
  getReviewVotesSummary,
  getVideoById,
} from "@/lib/db/repositories";
import { getLatestBountyForRequest } from "@/lib/db/settlementRepositories";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target.js";
import {
  PLATFORM_FEE_BPS,
  computeBountyFeeSplit,
  rankReviewsForBounty,
} from "@/lib/rmv/bountyScoring.js";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";
import { resolvePlaybackMediaUrl, resolveThumbnailMediaUrl } from "@/lib/media/storage.js";

export async function GET(req, context) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_public"), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const video = await getVideoById(request.video_id || request.videoId);
  const session = await getSession();
  const isOwner = Boolean(
    session?.userId && (request.user_id || request.userId) === session.userId,
  );
  const isAdmin = isRmvAdmin(session);
  const isPublicVideo = Boolean(video?.is_public || video?.isPublic);
  const visibility = video?.visibility || (isPublicVideo ? "public" : "private");
  const requireAccessCode =
    visibility === "private" && Boolean(video?.require_access_code || video?.requireAccessCode);
  const isOpenRequest = request.status === "open";

  if (!isOwner && !isAdmin && video && requireAccessCode) {
    const jar = await cookies();
    const unlockCookieValue = jar.get(privateUnlockCookieName(video.id))?.value || "";
    const access = await checkVideoAccess({
      video,
      userId: session?.userId || "",
      isAdmin,
      unlockCookieValue,
    });
    if (!access.allowed) {
      return NextResponse.json(
        {
          error: "This private campaign requires a one-time access code.",
          requiresAccessCode: true,
          videoId: video.id,
        },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  }

  // Private videos on closed/non-public requests are visible only to their owner or admin
  if (!isOwner && !isAdmin && (!isPublicVideo || visibility === "private") && !isOpenRequest) {
    return NextResponse.json(
      { error: "Not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const rawReviews = (await listPublicReviewsForRequest(id)) || [];
  const rankedReviews = rankReviewsForBounty(rawReviews);
  const { counts: voteCounts, viewerVoted } = await getReviewVotesSummary(
    rankedReviews.map((r) => r.id),
    session?.userId || "",
  );
  const rawBounty = await getLatestBountyForRequest(id);
  const feeSplit = rawBounty
    ? computeBountyFeeSplit(
        rawBounty.amount_cents,
        Number(rawBounty.platform_fee_bps ?? PLATFORM_FEE_BPS),
      )
    : null;
  const bounty = rawBounty
    ? {
        id: rawBounty.id,
        amount_cents: rawBounty.amount_cents,
        platform_fee_bps: feeSplit.feeBps,
        platform_fee_cents: feeSplit.feeCents,
        net_pool_cents: feeSplit.netPoolCents,
        min_top_percentile: rawBounty.min_top_percentile,
        status: rawBounty.status,
        asset: rawBounty.asset || "USDC",
        chain_family: rawBounty.chain_family || "solana",
        network: rawBounty.network || "",
        chain_id: rawBounty.chain_id ?? null,
        terms_note: rawBounty.terms_note || "",
        split_mode: rawBounty.split_mode || "equal",
        created_at: rawBounty.created_at,
      }
    : null;

  return NextResponse.json(
    {
      isOwner,
      request: {
        id: request.id,
        videoId: request.video_id || request.videoId,
        title: video?.title || "Review request",
        brief: request.goals || "",
        description: video?.description || "",
        blobUrl: video
          ? resolvePlaybackMediaUrl(video, {
              isPrivate: visibility === "private" || !isPublicVideo,
              ownerUserId: video.user_id || video.userId || "",
            })
          : "",
        thumbnailUrl: video ? resolveThumbnailMediaUrl(video) : "",
        panoramaVideoId: video?.panorama_video_id || video?.panoramaVideoId || "",
        isPublic: isPublicVideo,
        reviewMode: request.review_mode || request.reviewMode || "full",
        hookSeconds: request.hook_seconds || request.hookSeconds || 10,
        reviewerTarget: request.reviewer_target || request.reviewerTarget || 10,
        status: request.status,
        createdAt: request.created_at || request.createdAt,
      },
      reviews: rankedReviews.map((r) => ({
        id: r.id,
        reviewerUserId: r.reviewer_user_id || r.reviewerUserId || "",
        reviewerHandle: r.reviewer_handle || "reviewer",
        body: r.body,
        scores: r.scores,
        timestamps: Array.isArray(r.timestamps) ? r.timestamps : [],
        keepWatching: r.keep_watching || r.keepWatching,
        protocolCommentId: r.protocol_comment_id || r.protocolCommentId || "",
        protocolCid: r.protocol_cid || r.protocolCid || "",
        commitmentStatus: r.commitment_status || r.commitmentStatus || "",
        solanaCommitTx: r.solana_commit_tx || r.solanaCommitTx || "",
        aiScore: Number(r.ranking_score || 0),
        aiRank: r.ai_rank,
        finalRank: r.final_rank,
        creatorRank: r.creator_rank ?? null,
        upvoteCount: voteCounts.get(r.id) || 0,
        viewerUpvoted: viewerVoted.has(r.id),
        createdAt: r.created_at || r.createdAt,
      })),
      bounty,
      threadTarget: reviewRequestThreadTarget(id),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
