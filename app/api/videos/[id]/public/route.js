import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { publicReviewerHandle, rateLimitKey } from "@/lib/api/helpers";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";
import { getUserById, getVideoById, checkVideoAccess } from "@/lib/db/repositories";
import { videoThreadTarget } from "@/lib/commentProtocol/target";
import { buildProtocolEmbedSrc } from "@/lib/commentProtocol/embed";
import { PLATFORM_FEE_BPS, computeBountyFeeSplit } from "@/lib/rmv/bountyScoring.js";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";
import { resolvePlaybackMediaUrl, resolveThumbnailMediaUrl } from "@/lib/media/storage.js";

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

async function findActiveBountyForRequests(requestIds) {
  if (!requestIds.length) return null;
  if (hasDatabase()) {
    const res = await sql(
      `select distinct on (review_request_id) *
       from rmv_bounties
       where review_request_id = any($1::text[])
       order by review_request_id, created_at desc`,
      [requestIds],
    );
    const byReq = new Map(res.rows.map((b) => [b.review_request_id, b]));
    for (const rid of requestIds) {
      const bounty = byReq.get(rid);
      if (bounty) return bounty;
    }
    return null;
  }
  const idSet = new Set(requestIds);
  const byReq = new Map();
  for (const b of getStore().bounties || []) {
    const rid = b.review_request_id || b.reviewRequestId;
    if (idSet.has(rid)) {
      byReq.set(rid, b);
    }
  }
  for (const rid of requestIds) {
    const bounty = byReq.get(rid);
    if (bounty) return bounty;
  }
  return null;
}

export async function GET(req, context) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_public"), 120, 60_000))) {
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
  const isAdmin = isRmvAdmin(session);
  const isPublicVideo = Boolean(video.is_public || video.isPublic);
  const visibility = video.visibility || (isPublicVideo ? "public" : "private");
  const requireAccessCode =
    visibility === "private" && Boolean(video.require_access_code || video.requireAccessCode);

  const allRequests = await listRequestsForVideo(video.id);
  const openRequests = allRequests.filter((r) => r.status === "open");

  const threadTarget = videoThreadTarget(video.id);
  const creatorUser = await getUserById(ownerId);
  const creatorHandle = publicReviewerHandle(
    ownerId,
    "",
    creatorUser?.display_name || creatorUser?.displayName || "",
  );

  // Code-gated private links: verify grant (DB user grant or signed HttpOnly unlock cookie)
  if (!isOwner && !isAdmin && requireAccessCode) {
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
          locked: true,
          requiresAccessCode: true,
          isOwner: false,
          video: {
            id: video.id,
            title: "Private video",
            isPublic: false,
            visibility: "private",
            requireAccessCode: true,
            creatorHandle,
            createdAt: video.created_at || video.createdAt,
          },
          shareUrl: threadTarget.id,
        },
        { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
      );
    }
  } else if (
    !isOwner &&
    !isAdmin &&
    (!isPublicVideo || visibility === "private") &&
    openRequests.length === 0
  ) {
    return NextResponse.json(
      { error: "Video not found" },
      { status: 404, headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
    );
  }

  const visibleRequests = isOwner || isAdmin ? allRequests : openRequests;

  let activeBounty = null;
  const rawBounty = await findActiveBountyForRequests(visibleRequests.map((r) => r.id));
  if (rawBounty) {
    const feeSplit = computeBountyFeeSplit(
      rawBounty.amount_cents,
      Number(rawBounty.platform_fee_bps ?? PLATFORM_FEE_BPS),
    );
    activeBounty = {
      id: rawBounty.id,
      reviewRequestId: rawBounty.review_request_id || rawBounty.reviewRequestId,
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
  }

  const isPrivateMedia = visibility === "private" || !isPublicVideo;
  const playbackBlobUrl = resolvePlaybackMediaUrl(video, {
    isPrivate: isPrivateMedia,
    ownerUserId: ownerId,
  });
  const resolvedThumbnailUrl = resolveThumbnailMediaUrl(video);
  const hasCookie = Boolean(req.headers.get("cookie"));
  const cacheHeader =
    isPublicVideo && visibility === "public" && !requireAccessCode && !session?.userId && !hasCookie
      ? "public, s-maxage=15, stale-while-revalidate=60"
      : "private, no-store";

  return NextResponse.json(
    {
      locked: false,
      requiresAccessCode: requireAccessCode,
      video: {
        id: video.id,
        title: video.title || "Video",
        description: video.description || "",
        blobUrl: playbackBlobUrl,
        streamUrl: isPrivateMedia
          ? playbackBlobUrl
          : video.stream_url || video.streamUrl
            ? playbackBlobUrl || video.stream_url || video.streamUrl
            : "",
        thumbnailUrl: resolvedThumbnailUrl,
        panoramaVideoId: video.panorama_video_id || video.panoramaVideoId || "",
        isPublic: isPublicVideo,
        visibility,
        requireAccessCode,
        creatorUserId: ownerId,
        creatorHandle,
        createdAt: video.created_at || video.createdAt,
      },
      isOwner,
      reviewRequests: visibleRequests,
      bounty: activeBounty,
      shareUrl: threadTarget.id,
      threadTarget,
      embedSrc: buildProtocolEmbedSrc({ targetUrl: threadTarget.id }),
    },
    { headers: { "Cache-Control": cacheHeader, Vary: "Cookie" } },
  );
}
