import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { publicReviewerHandle, rateLimitKey } from "@/lib/api/helpers";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";
import { getVideoById } from "@/lib/db/repositories";
import { getLatestBountyForRequest } from "@/lib/db/settlementRepositories";
import { hasUserVideoAccessGrant } from "@/lib/db/privateAccessRepositories";
import { videoThreadTarget } from "@/lib/commentProtocol/target";
import { buildProtocolEmbedSrc } from "@/lib/commentProtocol/embed";
import { PLATFORM_FEE_BPS, computeBountyFeeSplit } from "@/lib/rmv/bountyScoring.js";
import {
  privateUnlockCookieName,
  verifyPrivateVideoUnlockToken,
} from "@/lib/rmv/accessCodes.js";

async function listRequestsForVideo(videoId) {
  if (hasDatabase()) {
    const res = await sql(
      `select id, status, goals, review_mode, hook_seconds, reviewer_target, created_at
       from rmv_review_requests
       where video_id = $1
       order by created_at desc
       limit 10`,
      [videoId],
    );
    return res.rows.map((r) => ({
      id: r.id,
      status: r.status,
      goals: r.goals || "",
      reviewMode: r.review_mode || "full",
      hookSeconds: r.hook_seconds || 10,
      reviewerTarget: r.reviewer_target || 10,
      createdAt: r.created_at,
    }));
  }
  return (getStore().reviewRequests || [])
    .filter((r) => (r.videoId || r.video_id) === videoId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 10)
    .map((r) => ({
      id: r.id,
      status: r.status,
      goals: r.goals || "",
      reviewMode: r.reviewMode || r.review_mode || "full",
      hookSeconds: r.hookSeconds || r.hook_seconds || 10,
      reviewerTarget: r.reviewerTarget || r.reviewer_target || 10,
      createdAt: r.createdAt || r.created_at,
    }));
}

export async function GET(req, context) {
  if (!checkRateLimit(rateLimitKey(req, "rmv_vid_public"), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { id } = await context.params;
  const video = await getVideoById(id);
  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const session = await getSession();
  const ownerId = video.user_id || video.userId;
  const isOwner = Boolean(session?.userId && ownerId === session.userId);
  const isAdmin = isRmvAdmin(session?.privyUserId);
  const isPublicVideo = Boolean(video.is_public || video.isPublic);
  const visibility = video.visibility || (isPublicVideo ? "public" : "private");
  const requireAccessCode =
    visibility === "private" && Boolean(video.require_access_code || video.requireAccessCode);

  const allRequests = await listRequestsForVideo(video.id);
  const openRequests = allRequests.filter((r) => r.status === "open");

  const threadTarget = videoThreadTarget(video.id);

  // Code-gated private links: verify grant (DB user grant or signed HttpOnly unlock cookie)
  if (!isOwner && !isAdmin && requireAccessCode) {
    let unlocked = false;
    if (session?.userId) {
      unlocked = await hasUserVideoAccessGrant({ videoId: video.id, userId: session.userId });
    }
    if (!unlocked) {
      const jar = await cookies();
      const unlockCookie = jar.get(privateUnlockCookieName(video.id))?.value || "";
      unlocked = Boolean(verifyPrivateVideoUnlockToken(unlockCookie, video.id));
    }
    if (!unlocked) {
      return NextResponse.json({
        locked: true,
        requiresAccessCode: true,
        isOwner: false,
        video: {
          id: video.id,
          title: video.title || "Private video",
          isPublic: false,
          visibility: "private",
          requireAccessCode: true,
          creatorHandle: publicReviewerHandle(ownerId),
          createdAt: video.created_at || video.createdAt,
        },
        shareUrl: threadTarget.id,
      });
    }
  } else if (!isOwner && !isAdmin && !isPublicVideo && visibility !== "private" && openRequests.length === 0) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const visibleRequests = isOwner || isAdmin ? allRequests : openRequests;

  let activeBounty = null;
  for (const r of visibleRequests) {
    const rawBounty = await getLatestBountyForRequest(r.id);
    if (rawBounty) {
      const feeSplit = computeBountyFeeSplit(
        rawBounty.amount_cents,
        Number(rawBounty.platform_fee_bps ?? PLATFORM_FEE_BPS),
      );
      activeBounty = {
        id: rawBounty.id,
        reviewRequestId: r.id,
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
      };
      break;
    }
  }

  return NextResponse.json({
    locked: false,
    requiresAccessCode: requireAccessCode,
    video: {
      id: video.id,
      title: video.title || "Video",
      description: video.description || "",
      blobUrl: video.blob_url || video.blobUrl || "",
      panoramaVideoId: video.panorama_video_id || video.panoramaVideoId || "",
      isPublic: isPublicVideo,
      visibility,
      requireAccessCode,
      creatorUserId: ownerId,
      creatorHandle: publicReviewerHandle(ownerId),
      createdAt: video.created_at || video.createdAt,
    },
    isOwner,
    reviewRequests: visibleRequests,
    bounty: activeBounty,
    shareUrl: threadTarget.id,
    threadTarget,
    embedSrc: buildProtocolEmbedSrc({ targetUrl: threadTarget.id }),
  });
}
