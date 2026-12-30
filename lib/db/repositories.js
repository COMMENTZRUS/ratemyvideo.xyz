import { createHash } from "node:crypto";
import { after as nextAfter } from "next/server.js";
import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { publicReviewerHandle, sanitizeDisplayName } from "../api/validation.js";
import { verifyPrivateVideoUnlockToken } from "../rmv/accessCodes.js";
import {
  filterUncachedHandleSyncUsers,
  isHandleSyncConfigured,
  isHandleSyncRecentlyChecked,
  markHandleSyncChecked,
  resolveCommentProtocolHandles,
} from "../commentProtocol/handleSync.js";
import { deleteMediaObject } from "../media/storage.js";

function runInBackground(fn) {
  const safeTask = async () => {
    try {
      await fn();
    } catch {
      // ignore background task errors
    }
  };
  try {
    if (typeof nextAfter === "function") {
      nextAfter(safeTask);
      return;
    }
  } catch {
    // Outside a Next.js request context (unit tests, CLI scripts) — fall back below
  }
  void safeTask();
}

const PROTECTED_BOUNTY_STATUSES = ["funded", "settling", "settlement_partial", "settled"];
const BOUNTY_DELETE_CONFLICT_ERROR =
  "Cannot delete a video or campaign with a funded or settled USDC bounty.";

export const SCORE_DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

const STATIC_REVIEW_TEMPLATES = [
  {
    slug: "general",
    name: "General creative",
    category: "youtube",
    weights: { hook: 1, pacing: 1, clarity: 1, emotion: 1, conversion: 1 },
    dropoff_prompt: "Would you keep watching after this opening?",
  },
  {
    slug: "product_ad",
    name: "Product / performance ad",
    category: "ads",
    weights: { hook: 2, pacing: 1, clarity: 1, emotion: 1, conversion: 2 },
    dropoff_prompt: "Would you keep watching — and would you act on the CTA?",
  },
  {
    slug: "tiktok_short",
    name: "Short-form (TikTok / Reels)",
    category: "tiktok",
    weights: { hook: 2, pacing: 2, clarity: 1, emotion: 1, conversion: 1 },
    dropoff_prompt: "Scroll-stop check: would you keep watching?",
  },
  {
    slug: "film_trailer",
    name: "Film / long-form trailer",
    category: "trailers",
    weights: { hook: 2, pacing: 2, clarity: 2, emotion: 2, conversion: 1 },
    dropoff_prompt: "Theatrical hook: would you keep watching or buy a ticket?",
  },
  {
    slug: "brand_spot",
    name: "Brand / anthem spot",
    category: "ads",
    weights: { hook: 1, pacing: 2, clarity: 2, emotion: 2, conversion: 1 },
    dropoff_prompt: "Emotional resonance vs clarity of message?",
  },
];

function parseScoresCell(val) {
  if (val && typeof val === "object") return val;
  if (typeof val === "string" && val.trim()) {
    try {
      return JSON.parse(val);
    } catch {
      return {};
    }
  }
  return {};
}

function variantStatsFromReviews(reviewsRows) {
  const n = reviewsRows.length;
  if (!n) return { reviewCount: 0, avgComposite: null, keepWatching: { yes: 0, maybe: 0, no: 0 } };
  let sum = 0;
  let c = 0;
  let yes = 0;
  let maybe = 0;
  let no = 0;
  for (const r of reviewsRows) {
    const sc = parseScoresCell(r.scores);
    const t = SCORE_DIMS.reduce((s, d) => s + (Number(sc[d]) || 0), 0);
    if (t > 0) {
      sum += t / SCORE_DIMS.length;
      c += 1;
    }
    const k = String(r.keep_watching || r.keepWatching || "").toLowerCase();
    if (k === "yes") yes += 1;
    else if (k === "no") no += 1;
    else maybe += 1;
  }
  return {
    reviewCount: n,
    avgComposite: c ? Math.round((sum / c) * 100) / 100 : null,
    keepWatching: { yes, maybe, no },
  };
}

export async function ensureUser({ privyUserId, email = "", wallet = "", displayName = "" }) {
  const safeName = sanitizeDisplayName(displayName);
  if (hasDatabase()) {
    const userId = createId("usr");
    const res = await sql(
      `insert into rmv_users (id, privy_user_id, email, wallet, display_name)
       values ($1, $2, $3, $4, $5)
       on conflict (privy_user_id) do update set
         email = case when excluded.email <> '' then excluded.email else rmv_users.email end,
         wallet = case when excluded.wallet <> '' then excluded.wallet else rmv_users.wallet end,
         display_name = case
           when coalesce(rmv_users.display_name, '') = '' and excluded.display_name <> '' then excluded.display_name
           else coalesce(rmv_users.display_name, '')
         end
       returning *`,
      [userId, privyUserId, email, wallet, safeName],
    );
    return { user: res.rows[0] };
  }

  const db = getStore();
  let user = db.users.find((u) => u.privyUserId === privyUserId);
  if (!user) {
    user = {
      id: createId("usr"),
      privyUserId,
      email,
      wallet,
      display_name: safeName,
      displayName: safeName,
    };
    db.users.push(user);
  } else {
    if (email) user.email = email;
    if (wallet) user.wallet = wallet;
    if (safeName && !(user.display_name || user.displayName)) {
      user.display_name = safeName;
      user.displayName = safeName;
    }
  }
  return { user };
}

/**
 * Ensures an isolated guest commenter record keyed by normalized email.
 * Uses the `guest:` prefix so unauthenticated commenters can never collide with
 * or take over real Privy creator/reviewer accounts (`did:privy:...`).
 */
export async function ensureGuestEmailCommenter(rawEmail, rawDisplayName = "") {
  const email = String(rawEmail || "").trim().toLowerCase();
  if (!email) {
    throw new Error("Valid email is required");
  }
  const safeName = sanitizeDisplayName(rawDisplayName);
  const digest = createHash("sha256").update(email).digest("hex").slice(0, 24);
  const { user } = await ensureUser({
    privyUserId: `guest:${digest}`,
    email,
    wallet: "",
    displayName: safeName,
  });
  const existingName = String(user.display_name || user.displayName || "").trim();
  if (safeName && !existingName) {
    await updateUserDisplayName(user.id, safeName);
    user.display_name = safeName;
    user.displayName = safeName;
  }
  return { user };
}

/** Explicitly sets or clears a user's public display name (e.g. Creator Name on /profile). */
export async function updateUserDisplayName(userId, rawDisplayName = "") {
  const safeName = sanitizeDisplayName(rawDisplayName);
  if (hasDatabase()) {
    const res = await sql(
      "update rmv_users set display_name = $2 where id = $1 returning *",
      [userId, safeName],
    );
    return res.rows[0] || null;
  }
  const user = getStore().users.find((u) => u.id === userId) || null;
  if (user) {
    user.display_name = safeName;
    user.displayName = safeName;
  }
  return user;
}

/**
 * Syncs a Comment Protocol username onto a user only if they have not already
 * set a custom display name on RateMyVideo (keeps Creator names separate).
 */
export async function syncProtocolUsernameIfUnset(userId, rawUsername = "") {
  const safeName = sanitizeDisplayName(rawUsername);
  if (!userId || !safeName) return null;
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_users
       set display_name = $2
       where id = $1 and coalesce(display_name, '') = ''
       returning *`,
      [userId, safeName],
    );
    return res.rows[0] || null;
  }
  const user = getStore().users.find((u) => u.id === userId) || null;
  if (user && !(user.display_name || user.displayName)) {
    user.display_name = safeName;
    user.displayName = safeName;
  }
  return user;
}

export async function getUserById(userId) {
  if (!userId) return null;
  if (hasDatabase()) {
    const res = await sql("select * from rmv_users where id = $1 limit 1", [userId]);
    return res.rows[0] || null;
  }
  return getStore().users.find((u) => u.id === userId) || null;
}

export async function listVideosForUser(userId, limit = 100) {
  const n = Math.min(200, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      "select * from rmv_videos where user_id = $1 order by created_at desc limit $2",
      [userId, n],
    );
    return res.rows;
  }
  const db = getStore();
  return db.videos
    .filter((v) => v.userId === userId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, n);
}

export async function createVideo({
  userId,
  storageKey,
  blobUrl,
  streamUrl = "",
  thumbnailUrl = "",
  title,
  description,
  panoramaVideoId = "",
  visibility = "private",
  requireAccessCode = false,
}) {
  const id = createId("vid");
  const normalizedVisibility = visibility === "public" ? "public" : "private";
  const isPublic = normalizedVisibility === "public";
  const requireCode = normalizedVisibility === "private" ? Boolean(requireAccessCode) : false;

  if (hasDatabase()) {
    await sql(
      `insert into rmv_videos (id, user_id, storage_key, blob_url, stream_url, thumbnail_url, title, description, is_public, visibility, require_access_code, parent_video_id, panorama_video_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'',$12)`,
      [
        id,
        userId,
        storageKey,
        blobUrl || "",
        streamUrl || "",
        thumbnailUrl || "",
        title,
        description || "",
        isPublic,
        normalizedVisibility,
        requireCode,
        panoramaVideoId || "",
      ],
    );
    const res = await sql("select * from rmv_videos where id = $1", [id]);
    return res.rows[0];
  }
  const now = new Date().toISOString();
  const row = {
    id,
    user_id: userId,
    userId,
    storage_key: storageKey,
    storageKey,
    blob_url: blobUrl || "",
    blobUrl: blobUrl || "",
    stream_url: streamUrl || "",
    streamUrl: streamUrl || "",
    thumbnail_url: thumbnailUrl || "",
    thumbnailUrl: thumbnailUrl || "",
    title,
    description: description || "",
    is_public: isPublic,
    isPublic,
    visibility: normalizedVisibility,
    require_access_code: requireCode,
    requireAccessCode: requireCode,
    parent_video_id: "",
    parentVideoId: "",
    panorama_video_id: panoramaVideoId || "",
    panoramaVideoId: panoramaVideoId || "",
    created_at: now,
    createdAt: now,
  };
  getStore().videos.push(row);
  return row;
}

export async function deleteVideoForUser(videoId, userId, { deleteMedia = deleteMediaObject } = {}) {
  if (hasDatabase()) {
    const result = await withTransaction(async (txSql) => {
      const vidRes = await txSql(
        "select id, storage_key, blob_url, stream_url from rmv_videos where id = $1 and user_id = $2 for update",
        [videoId, userId],
      );
      if (!vidRes.rows.length) {
        return { ok: false, status: 404, error: "Not found" };
      }
      const videoRow = vidRes.rows[0];
      const protectedBounty = await txSql(
        `select b.id
         from rmv_bounties b
         join rmv_review_requests r on r.id = b.review_request_id
         where r.video_id = $1 and b.status = any($2::text[])
         limit 1
         for update of b`,
        [videoId, PROTECTED_BOUNTY_STATUSES],
      );
      if (protectedBounty.rows.length > 0) {
        return { ok: false, status: 409, error: BOUNTY_DELETE_CONFLICT_ERROR };
      }
      await txSql("delete from rmv_videos where id = $1 and user_id = $2", [videoId, userId]);
      return {
        ok: true,
        deletedMedia: {
          storageKey: videoRow.storage_key || "",
          blobUrl: videoRow.blob_url || "",
          streamUrl: videoRow.stream_url || "",
          ownerUserId: userId,
        },
      };
    });
    if (result.ok && result.deletedMedia && typeof deleteMedia === "function") {
      await deleteMedia(result.deletedMedia).catch(() => {});
    }
    return result.ok ? { ok: true } : result;
  }
  const db = getStore();
  const idx = db.videos.findIndex(
    (v) => v.id === videoId && (v.userId === userId || v.user_id === userId),
  );
  if (idx < 0) return { ok: false, status: 404, error: "Not found" };
  const removedVideo = db.videos[idx];
  const removedReqIds = new Set(
    db.reviewRequests
      .filter((r) => (r.videoId || r.video_id) === videoId)
      .map((r) => r.id),
  );
  const hasProtectedBounty = (db.bounties || []).some(
    (b) =>
      removedReqIds.has(b.review_request_id || b.reviewRequestId) &&
      PROTECTED_BOUNTY_STATUSES.includes(b.status),
  );
  if (hasProtectedBounty) {
    return { ok: false, status: 409, error: BOUNTY_DELETE_CONFLICT_ERROR };
  }
  db.videos.splice(idx, 1);
  // Cascade in memory store
  db.reviewRequests = db.reviewRequests.filter((r) => (r.videoId || r.video_id) !== videoId);
  db.reviews = db.reviews.filter((r) => !removedReqIds.has(r.requestId || r.request_id));
  db.bounties = (db.bounties || []).filter(
    (b) => !removedReqIds.has(b.review_request_id || b.reviewRequestId),
  );
  if (typeof deleteMedia === "function") {
    await deleteMedia({
      storageKey: removedVideo.storage_key || removedVideo.storageKey || "",
      blobUrl: removedVideo.blob_url || removedVideo.blobUrl || "",
      streamUrl: removedVideo.stream_url || removedVideo.streamUrl || "",
      ownerUserId: userId,
    }).catch(() => {});
  }
  return { ok: true };
}

export async function updateVideoPanoramaId(videoId, userId, panoramaVideoId) {
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_videos set panorama_video_id = $3 where id = $1 and user_id = $2 returning *`,
      [videoId, userId, panoramaVideoId || ""],
    );
    return res.rows[0] || null;
  }
  const db = getStore();
  const row = db.videos.find((v) => v.id === videoId && v.userId === userId);
  if (row) {
    row.panorama_video_id = panoramaVideoId || "";
    row.panoramaVideoId = panoramaVideoId || "";
  }
  return row || null;
}

export async function getVideoForUser(videoId, userId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_videos where id = $1 and user_id = $2 limit 1", [
      videoId,
      userId,
    ]);
    return res.rows[0] || null;
  }
  const db = getStore();
  return db.videos.find((v) => v.id === videoId && v.userId === userId) || null;
}

export async function getVideoById(videoId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_videos where id = $1 limit 1", [videoId]);
    return res.rows[0] || null;
  }
  return getStore().videos.find((v) => v.id === videoId) || null;
}

export async function listReviewTemplates() {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_review_templates order by name asc");
    return res.rows;
  }
  return STATIC_REVIEW_TEMPLATES.map((t) => ({ ...t, weights: { ...t.weights } }));
}

export async function isValidTemplateSlug(slug) {
  const clean = String(slug || "").trim();
  if (!clean) return false;
  const templates = await listReviewTemplates();
  return templates.some((t) => t.slug === clean);
}

export async function createReviewRequest({
  userId,
  videoId,
  goals,
  reviewerTarget,
  templateSlug = "general",
  reviewMode = "full",
  hookSeconds = 10,
  abCampaignId = "",
  abLabel = "",
  audienceJson = {},
}) {
  const id = createId("req");
  const target = Math.min(500, Math.max(1, Number(reviewerTarget) || 10));
  const template_slug = String(templateSlug || "general").slice(0, 64);
  const review_mode = reviewMode === "hook" ? "hook" : "full";
  const hook_seconds = Math.min(120, Math.max(3, Number(hookSeconds) || 10));
  const ab_campaign_id = String(abCampaignId || "").slice(0, 64);
  const ab_label = String(abLabel || "").slice(0, 48);
  const audience = audienceJson && typeof audienceJson === "object" ? audienceJson : {};

  if (hasDatabase()) {
    await sql(
      `insert into rmv_review_requests (id, video_id, user_id, goals, reviewer_target, status, template_slug, review_mode, hook_seconds, ab_campaign_id, ab_label, audience_json)
       values ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9,$10,$11::jsonb)`,
      [
        id,
        videoId,
        userId,
        goals || "",
        target,
        template_slug,
        review_mode,
        hook_seconds,
        ab_campaign_id,
        ab_label,
        JSON.stringify(audience),
      ],
    );
    const res = await sql("select * from rmv_review_requests where id = $1", [id]);
    return res.rows[0];
  }
  const now = new Date().toISOString();
  const row = {
    id,
    video_id: videoId,
    videoId,
    user_id: userId,
    userId,
    goals: goals || "",
    reviewer_target: target,
    reviewerTarget: target,
    status: "open",
    template_slug,
    templateSlug: template_slug,
    review_mode,
    reviewMode: review_mode,
    hook_seconds,
    hookSeconds: hook_seconds,
    ab_campaign_id,
    abCampaignId: ab_campaign_id,
    ab_label,
    abLabel: ab_label,
    audience_json: audience,
    audienceJson: audience,
    created_at: now,
    createdAt: now,
  };
  getStore().reviewRequests.push(row);
  return row;
}

export async function updateReviewRequestStatus(requestId, userId, status) {
  if (!["open", "closed", "complete"].includes(status)) return null;
  if (hasDatabase()) {
    const res = await sql(
      "update rmv_review_requests set status = $3 where id = $1 and user_id = $2 returning *",
      [requestId, userId, status],
    );
    return res.rows[0] || null;
  }
  const r = getStore().reviewRequests.find((x) => x.id === requestId && x.userId === userId);
  if (!r) return null;
  r.status = status;
  return r;
}

export async function deleteReviewRequestForUser(requestId, userId) {
  if (hasDatabase()) {
    return withTransaction(async (txSql) => {
      const reqRes = await txSql(
        "select id from rmv_review_requests where id = $1 and user_id = $2 for update",
        [requestId, userId],
      );
      if (!reqRes.rows.length) {
        return { ok: false, status: 404, error: "Not found" };
      }
      const protectedBounty = await txSql(
        `select id
         from rmv_bounties
         where review_request_id = $1 and status = any($2::text[])
         limit 1
         for update`,
        [requestId, PROTECTED_BOUNTY_STATUSES],
      );
      if (protectedBounty.rows.length > 0) {
        return { ok: false, status: 409, error: BOUNTY_DELETE_CONFLICT_ERROR };
      }
      await txSql("delete from rmv_review_requests where id = $1 and user_id = $2", [
        requestId,
        userId,
      ]);
      return { ok: true };
    });
  }
  const db = getStore();
  const idx = db.reviewRequests.findIndex(
    (r) => r.id === requestId && (r.userId === userId || r.user_id === userId),
  );
  if (idx < 0) return { ok: false, status: 404, error: "Not found" };
  const hasProtectedBounty = (db.bounties || []).some(
    (b) =>
      (b.review_request_id || b.reviewRequestId) === requestId &&
      PROTECTED_BOUNTY_STATUSES.includes(b.status),
  );
  if (hasProtectedBounty) {
    return { ok: false, status: 409, error: BOUNTY_DELETE_CONFLICT_ERROR };
  }
  db.reviewRequests.splice(idx, 1);
  db.reviews = db.reviews.filter((r) => (r.requestId || r.request_id) !== requestId);
  db.bounties = (db.bounties || []).filter(
    (b) => (b.review_request_id || b.reviewRequestId) !== requestId,
  );
  return { ok: true };
}

export async function listMyReviewRequests(userId, limit = 100) {
  const n = Math.min(200, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      `select r.*,
              coalesce(rc.review_count, 0)::int as review_count,
              b.amount_cents as bounty_amount_cents,
              b.status as bounty_status
       from (
         select req.*,
                v.title as video_title,
                v.blob_url as video_blob_url,
                v.panorama_video_id,
                v.is_public as video_is_public
         from rmv_review_requests req
         join rmv_videos v on v.id = req.video_id
         where req.user_id = $1
         order by req.created_at desc
         limit $2
       ) r
       left join lateral (
         select count(*)::int as review_count from rmv_reviews where request_id = r.id
       ) rc on true
       left join lateral (
         select amount_cents, status from rmv_bounties
         where review_request_id = r.id order by created_at desc limit 1
       ) b on true
       order by r.created_at desc`,
      [userId, n],
    );
    return res.rows;
  }
  const db = getStore();
  return db.reviewRequests
    .filter((r) => r.userId === userId)
    .map((r) => {
      const v = db.videos.find((x) => x.id === r.videoId);
      const revCount = db.reviews.filter((rev) => rev.requestId === r.id).length;
      const b = [...db.bounties].reverse().find((x) => x.review_request_id === r.id);
      return {
        ...r,
        video_title: v?.title,
        video_blob_url: v?.blobUrl || v?.blob_url,
        panorama_video_id: v?.panorama_video_id || v?.panoramaVideoId || "",
        video_is_public: Boolean(v?.is_public || v?.isPublic),
        review_count: revCount,
        bounty_amount_cents: b?.amount_cents ?? null,
        bounty_status: b?.status ?? null,
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, n);
}

export async function listOpenReviewRequestsForReviewer(excludeUserId, limit = 100) {
  const n = Math.min(200, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      `select r.*,
              coalesce(rc.review_count, 0)::int as review_count,
              exists(
                select 1 from rmv_reviews myr
                where myr.request_id = r.id and myr.reviewer_user_id = $1
              ) as already_reviewed,
              b.amount_cents as bounty_amount_cents,
              b.status as bounty_status
       from (
         select req.*,
                v.title as video_title,
                v.blob_url as video_blob_url,
                v.panorama_video_id
         from rmv_review_requests req
         join rmv_videos v on v.id = req.video_id
         where req.status = 'open'
           and v.user_id <> $1
           and v.is_public = true
           and v.visibility = 'public'
           and v.require_access_code = false
         order by req.created_at desc
         limit $2
       ) r
       left join lateral (
         select count(*)::int as review_count from rmv_reviews where request_id = r.id
       ) rc on true
       left join lateral (
         select amount_cents, status from rmv_bounties
         where review_request_id = r.id order by created_at desc limit 1
       ) b on true
       order by r.created_at desc`,
      [excludeUserId, n],
    );
    return res.rows;
  }
  const db = getStore();
  return db.reviewRequests
    .filter((r) => {
      if (r.status !== "open") return false;
      const v = db.videos.find((x) => x.id === (r.videoId || r.video_id));
      if (!v || (v.userId || v.user_id) === excludeUserId) return false;
      const isPublicVideo = Boolean(v.is_public || v.isPublic);
      const visibility = v.visibility || (isPublicVideo ? "public" : "private");
      const requireAccessCode = Boolean(v.require_access_code || v.requireAccessCode);
      return isPublicVideo && visibility === "public" && !requireAccessCode;
    })
    .map((r) => {
      const v = db.videos.find((x) => x.id === r.videoId);
      const revCount = db.reviews.filter((rev) => rev.requestId === r.id).length;
      const alreadyReviewed = db.reviews.some(
        (rev) => rev.requestId === r.id && rev.reviewerUserId === excludeUserId,
      );
      const b = [...db.bounties].reverse().find((x) => x.review_request_id === r.id);
      return {
        ...r,
        video_title: v?.title,
        video_blob_url: v?.blobUrl || v?.blob_url,
        panorama_video_id: v?.panorama_video_id || v?.panoramaVideoId || "",
        review_count: revCount,
        already_reviewed: alreadyReviewed,
        bounty_amount_cents: b?.amount_cents ?? null,
        bounty_status: b?.status ?? null,
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, n);
}

export async function getReviewRequestById(requestId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_review_requests where id = $1 limit 1", [requestId]);
    return res.rows[0] || null;
  }
  return getStore().reviewRequests.find((r) => r.id === requestId) || null;
}

export async function countReviewsForRequest(requestId) {
  if (hasDatabase()) {
    const res = await sql("select count(*)::int as c from rmv_reviews where request_id = $1", [
      requestId,
    ]);
    return res.rows[0]?.c ?? 0;
  }
  return getStore().reviews.filter((x) => x.requestId === requestId).length;
}

async function bumpReviewerProfileDb(txSql, reviewerUserId) {
  await txSql(
    `insert into rmv_reviewer_profiles (user_id, reviews_completed, credibility_score, updated_at)
     values ($1, 1, 0.2::numeric, now())
     on conflict (user_id) do update set
       reviews_completed = rmv_reviewer_profiles.reviews_completed + 1,
       credibility_score = least(99::numeric, rmv_reviewer_profiles.credibility_score + 0.2::numeric),
       updated_at = now()`,
    [reviewerUserId],
  );
}

function bumpReviewerProfileMemory(reviewerUserId) {
  const db = getStore();
  let p = db.reviewerProfiles.find((x) => x.userId === reviewerUserId);
  if (!p) {
    p = {
      userId: reviewerUserId,
      reviewsCompleted: 0,
      credibilityScore: 0,
      bio: "",
      specialties: "",
      verifiedExpert: false,
    };
    db.reviewerProfiles.push(p);
  }
  p.reviewsCompleted += 1;
  p.credibilityScore = Math.min(99, (p.credibilityScore || 0) + 0.2);
}

export async function submitReview({
  requestId,
  reviewerUserId,
  body,
  scores,
  keepWatching,
  timestamps = [],
  protocolCommentId = "",
  protocolCid = "",
}) {
  const scoresObj =
    scores && typeof scores === "object"
      ? Object.fromEntries(
          SCORE_DIMS.map((d) => [d, Math.min(5, Math.max(1, Math.round(Number(scores[d]) || 3)))]),
        )
      : Object.fromEntries(SCORE_DIMS.map((d) => [d, 3]));
  const kw =
    keepWatching === "yes" || keepWatching === "maybe" || keepWatching === "no"
      ? keepWatching
      : "maybe";
  const cleanTimestamps = Array.isArray(timestamps)
    ? timestamps
        .slice(0, 30)
        .map((t) => ({
          seconds: Math.max(0, Math.round(Number(t?.seconds || 0))),
          note: String(t?.note || "").trim().slice(0, 400),
        }))
        .filter((t) => t.note.length > 0)
    : [];
  const id = createId("rev");

  if (hasDatabase()) {
    try {
      return await withTransaction(async (txSql) => {
        const reqRes = await txSql(
          "select * from rmv_review_requests where id = $1 limit 1 for update",
          [requestId],
        );
        const request = reqRes.rows[0];
        if (!request || request.status !== "open") {
          return { ok: false, error: "Request not found or closed" };
        }
        const vidRes = await txSql("select id, user_id from rmv_videos where id = $1 limit 1", [
          request.video_id,
        ]);
        const video = vidRes.rows[0];
        if (!video) return { ok: false, error: "Video missing" };
        if (video.user_id === reviewerUserId) {
          return { ok: false, error: "You cannot review your own video" };
        }

        const existingCountRes = await txSql(
          "select count(*)::int as c from rmv_reviews where request_id = $1",
          [requestId],
        );
        const currentCount = existingCountRes.rows[0]?.c ?? 0;
        const target = request.reviewer_target ?? 10;
        if (currentCount >= target) {
          await txSql("update rmv_review_requests set status = 'complete' where id = $1", [requestId]);
          return { ok: false, error: "Review target has already been reached" };
        }

        const ins = await txSql(
          `insert into rmv_reviews (id, request_id, reviewer_user_id, body, scores, keep_watching, timestamps, protocol_comment_id, protocol_cid)
           values ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8,$9)
           returning created_at`,
          [
            id,
            requestId,
            reviewerUserId,
            body,
            JSON.stringify(scoresObj),
            kw,
            JSON.stringify(cleanTimestamps),
            protocolCommentId || "",
            protocolCid || "",
          ],
        );
        await bumpReviewerProfileDb(txSql, reviewerUserId);
        const n = currentCount + 1;
        if (n >= target) {
          await txSql("update rmv_review_requests set status = 'complete' where id = $1", [requestId]);
        }
        return {
          ok: true,
          reviewCount: n,
          reviewId: id,
          scores: scoresObj,
          keepWatching: kw,
          createdAt: ins.rows[0]?.created_at
            ? new Date(ins.rows[0].created_at).toISOString()
            : new Date().toISOString(),
        };
      });
    } catch (e) {
      if (String(e?.code) === "23505") {
        return { ok: false, error: "You already submitted a review for this request" };
      }
      throw e;
    }
  }

  const db = getStore();
  const request = db.reviewRequests.find((r) => r.id === requestId);
  if (!request || request.status !== "open") {
    return { ok: false, error: "Request not found or closed" };
  }
  const video = db.videos.find((v) => v.id === (request.video_id || request.videoId));
  if (!video) return { ok: false, error: "Video missing" };
  if ((video.user_id || video.userId) === reviewerUserId) {
    return { ok: false, error: "You cannot review your own video" };
  }
  if (db.reviews.some((x) => x.requestId === requestId && x.reviewerUserId === reviewerUserId)) {
    return { ok: false, error: "You already submitted a review for this request" };
  }
  const target = request.reviewer_target ?? request.reviewerTarget ?? 10;
  const currentCount = db.reviews.filter((x) => x.requestId === requestId).length;
  if (currentCount >= target) {
    request.status = "complete";
    return { ok: false, error: "Review target has already been reached" };
  }
  const createdAt = new Date().toISOString();
  db.reviews.push({
    id,
    requestId,
    reviewerUserId,
    body,
    scores: scoresObj,
    timestamps: cleanTimestamps,
    keep_watching: kw,
    keepWatching: kw,
    protocol_comment_id: protocolCommentId || "",
    protocolCommentId: protocolCommentId || "",
    protocol_cid: protocolCid || "",
    protocolCid: protocolCid || "",
    createdAt,
    created_at: createdAt,
  });
  bumpReviewerProfileMemory(reviewerUserId);
  const n = currentCount + 1;
  if (n >= target) {
    request.status = "complete";
  }
  return { ok: true, reviewCount: n, reviewId: id, scores: scoresObj, keepWatching: kw, createdAt };
}

export async function linkReviewProtocolComment(reviewId, reviewerUserId, { protocolCommentId, protocolCid }) {
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_reviews
       set protocol_comment_id = $3, protocol_cid = $4
       where id = $1 and reviewer_user_id = $2
       returning id`,
      [reviewId, reviewerUserId, protocolCommentId || "", protocolCid || ""],
    );
    return res.rows.length > 0;
  }
  const row = getStore().reviews.find((r) => r.id === reviewId && r.reviewerUserId === reviewerUserId);
  if (!row) return false;
  row.protocol_comment_id = protocolCommentId || "";
  row.protocolCommentId = protocolCommentId || "";
  row.protocol_cid = protocolCid || "";
  row.protocolCid = protocolCid || "";
  return true;
}

export async function markUsersHandleSyncChecked(userIds = []) {
  const cleanIds = Array.from(
    new Set((Array.isArray(userIds) ? userIds : [userIds]).map((x) => String(x || "").trim()).filter(Boolean)),
  );
  if (!cleanIds.length) return;
  for (const uid of cleanIds) markHandleSyncChecked(uid);
  if (hasDatabase()) {
    await sql(
      "update rmv_users set handle_sync_checked_at = now() where id = any($1::text[])",
      [cleanIds],
    ).catch(() => {});
  } else {
    const nowIso = new Date().toISOString();
    const idSet = new Set(cleanIds);
    for (const u of getStore().users || []) {
      if (idSet.has(u.id)) u.handle_sync_checked_at = nowIso;
    }
  }
}

async function syncProtocolUsernamesBatch(entries = []) {
  const clean = [];
  for (const entry of entries) {
    const uid = String(entry?.userId || "").trim();
    const safeName = sanitizeDisplayName(entry?.username || "");
    if (uid && safeName) clean.push({ userId: uid, displayName: safeName });
  }
  if (!clean.length) return;
  if (hasDatabase()) {
    await sql(
      `update rmv_users as u
       set display_name = v.display_name
       from unnest($1::text[], $2::text[]) as v(id, display_name)
       where u.id = v.id and coalesce(u.display_name, '') = ''`,
      [clean.map((e) => e.userId), clean.map((e) => e.displayName)],
    ).catch(() => {});
    return;
  }
  const byId = new Map(clean.map((e) => [e.userId, e.displayName]));
  for (const u of getStore().users || []) {
    const nextName = byId.get(u.id);
    if (nextName && !(u.display_name || u.displayName)) {
      u.display_name = nextName;
      u.displayName = nextName;
    }
  }
}

const inFlightHandleBackfill = new Set();

function scheduleBackgroundHandleBackfill(staleRows) {
  if (!isHandleSyncConfigured()) return;
  if (!Array.isArray(staleRows) || staleRows.length === 0) return;
  const candidates = [];
  const seen = new Set();
  for (const r of staleRows) {
    if (candidates.length >= 30) break;
    if (!r.reviewer_user_id || seen.has(r.reviewer_user_id) || inFlightHandleBackfill.has(r.reviewer_user_id)) {
      continue;
    }
    seen.add(r.reviewer_user_id);
    inFlightHandleBackfill.add(r.reviewer_user_id);
    candidates.push({
      userId: r.reviewer_user_id,
      email: r._reviewer_email || "",
      wallet: r._reviewer_wallet || "",
      checkedAt: r._handle_sync_checked_at || null,
    });
  }
  if (!candidates.length) return;

  // Non-blocking background backfill via Next.js after() (falls back safely in tests/scripts)
  runInBackground(async () => {
    try {
      const toQuery = await filterUncachedHandleSyncUsers(candidates);
      if (!toQuery.length) return;

      const resolved = await resolveCommentProtocolHandles({
        emails: toQuery.map((r) => r.email).filter(Boolean),
        wallets: toQuery.map((r) => r.wallet).filter(Boolean),
      });
      // Never negative-cache users on transient HTTP/network failures
      if (!resolved.ok) return;

      const matches = [];
      for (const r of toQuery) {
        const emailKey = String(r.email || "").trim().toLowerCase();
        const walletKey = String(r.wallet || "").trim();
        const matched =
          (emailKey && resolved.byEmail[emailKey]) ||
          (walletKey && resolved.byWallet[walletKey]) ||
          "";
        if (matched) {
          matches.push({ userId: r.userId, username: matched });
        }
      }
      await Promise.all([
        markUsersHandleSyncChecked(toQuery.map((r) => r.userId)),
        syncProtocolUsernamesBatch(matches),
      ]);
    } catch {
      // ignore background backfill errors
    } finally {
      for (const item of candidates) inFlightHandleBackfill.delete(item.userId);
    }
  });
}

export async function listReviewsForRequest(requestId, ownerUserId) {
  const request = await getReviewRequestById(requestId);
  if (!request) return null;
  const ridUser = request.user_id || request.userId;
  if (ownerUserId && ridUser !== ownerUserId) return null;

  if (hasDatabase()) {
    const res = await sql(
      `select rev.id, rev.request_id, rev.reviewer_user_id, rev.body, rev.scores, rev.keep_watching,
              rev.timestamps, rev.protocol_comment_id, rev.protocol_cid, rev.commitment_status,
              rev.solana_commit_tx, rev.solana_record_pubkey, rev.attestation_tx, rev.creator_rank,
              rev.created_at, prof.credibility_score,
              coalesce(u.display_name, '') as reviewer_display_name,
              coalesce(u.email, '') as _reviewer_email,
              coalesce(u.wallet, '') as _reviewer_wallet,
              u.handle_sync_checked_at as _handle_sync_checked_at
       from rmv_reviews rev
       left join rmv_reviewer_profiles prof on prof.user_id = rev.reviewer_user_id
       left join rmv_users u on u.id = rev.reviewer_user_id
       where rev.request_id = $1
       order by rev.created_at asc
       limit 500`,
      [requestId],
    );

    // Zero synchronous external HTTP calls on reads: schedule background backfill ONLY for
    // users without a display_name who haven't been checked within the 24h negative-cache window.
    const staleUnresolved = res.rows.filter(
      (r) =>
        !sanitizeDisplayName(r.reviewer_display_name) &&
        (r._reviewer_email || r._reviewer_wallet) &&
        !isHandleSyncRecentlyChecked(r.reviewer_user_id, r._handle_sync_checked_at),
    );
    if (staleUnresolved.length > 0) {
      scheduleBackgroundHandleBackfill(staleUnresolved);
    }

    return res.rows.map((r) => {
      const { _reviewer_email, _reviewer_wallet, _handle_sync_checked_at, ...safeRow } = r;
      void _reviewer_email;
      void _reviewer_wallet;
      void _handle_sync_checked_at;
      const resolvedDisplayName = safeRow.reviewer_display_name || "";
      return {
        ...safeRow,
        reviewer_display_name: resolvedDisplayName,
        reviewer_handle: publicReviewerHandle(safeRow.reviewer_user_id, "", resolvedDisplayName),
        scores: parseScoresCell(safeRow.scores),
        timestamps: Array.isArray(safeRow.timestamps) ? safeRow.timestamps : [],
        keep_watching: safeRow.keep_watching || "",
        creator_rank: safeRow.creator_rank != null ? Number(safeRow.creator_rank) : null,
        credibility_score: Number(safeRow.credibility_score || 0),
      };
    });
  }
  const db = getStore();
  return db.reviews
    .filter((r) => r.requestId === requestId)
    .sort((a, b) =>
      String(a.createdAt || a.created_at || "").localeCompare(
        String(b.createdAt || b.created_at || ""),
      ),
    )
    .slice(0, 500)
    .map((r) => {
      const prof = db.reviewerProfiles.find((p) => p.userId === r.reviewerUserId);
      const usr = db.users.find((u) => u.id === r.reviewerUserId);
      return {
        id: r.id,
        request_id: r.requestId,
        reviewer_user_id: r.reviewerUserId,
        reviewer_handle: publicReviewerHandle(
          r.reviewerUserId,
          "",
          usr?.display_name || usr?.displayName || "",
        ),
        body: r.body,
        timestamps: Array.isArray(r.timestamps) ? r.timestamps : [],
        protocol_comment_id: r.protocol_comment_id || r.protocolCommentId || "",
        protocol_cid: r.protocol_cid || r.protocolCid || "",
        commitment_status: r.commitment_status || r.commitmentStatus || "",
        solana_commit_tx: r.solana_commit_tx || r.solanaCommitTx || "",
        solana_record_pubkey: r.solana_record_pubkey || r.solanaRecordPubkey || "",
        attestation_tx: r.attestation_tx || r.attestationTx || "",
        creator_rank:
          r.creator_rank != null
            ? Number(r.creator_rank)
            : r.creatorRank != null
              ? Number(r.creatorRank)
              : null,
        credibility_score: Number(prof?.credibilityScore || 0),
        created_at: r.createdAt || r.created_at,
        scores: parseScoresCell(r.scores),
        keep_watching: r.keep_watching || r.keepWatching || "",
      };
    });
}

export async function listPublicReviewsForRequest(requestId) {
  return listReviewsForRequest(requestId, null);
}

export async function getCachedReviewSummary(requestId, expectedReviewCount) {
  if (hasDatabase()) {
    const res = await sql(
      "select review_count, summary_json from rmv_review_summaries where request_id = $1 limit 1",
      [requestId],
    );
    const row = res.rows[0];
    if (row && Number(row.review_count) === Number(expectedReviewCount)) {
      return row.summary_json;
    }
    return null;
  }
  const row = getStore().reviewSummaries.find((s) => s.requestId === requestId);
  if (row && Number(row.reviewCount) === Number(expectedReviewCount)) {
    return row.summaryJson;
  }
  return null;
}

export async function saveCachedReviewSummary(requestId, reviewCount, summaryJson) {
  if (hasDatabase()) {
    await sql(
      `insert into rmv_review_summaries (request_id, review_count, summary_json, updated_at)
       values ($1, $2, $3::jsonb, now())
       on conflict (request_id) do update set
         review_count = excluded.review_count,
         summary_json = excluded.summary_json,
         updated_at = now()`,
      [requestId, Number(reviewCount || 0), JSON.stringify(summaryJson || {})],
    );
    return;
  }
  const db = getStore();
  const ex = db.reviewSummaries.find((s) => s.requestId === requestId);
  if (ex) {
    ex.reviewCount = Number(reviewCount || 0);
    ex.summaryJson = summaryJson;
  } else {
    db.reviewSummaries.push({ requestId, reviewCount: Number(reviewCount || 0), summaryJson });
  }
}

export async function createRmvContentReport({
  reporterPrivyUserId,
  targetType,
  targetId,
  reason,
  notes = "",
}) {
  const id = createId("rep");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_content_reports (id, reporter_privy_user_id, target_type, target_id, reason, notes, status)
       values ($1,$2,$3,$4,$5,$6,'open')`,
      [id, reporterPrivyUserId || "", targetType, targetId, reason, notes || ""],
    );
    const res = await sql("select * from rmv_content_reports where id = $1", [id]);
    return res.rows[0];
  }
  const row = {
    id,
    reporter_privy_user_id: reporterPrivyUserId || "",
    target_type: targetType,
    target_id: targetId,
    reason,
    notes: notes || "",
    status: "open",
    created_at: new Date().toISOString(),
  };
  getStore().contentReports.push(row);
  return row;
}

export async function listRmvContentReports(limit = 200) {
  const n = Math.min(500, Math.max(1, Number(limit) || 200));
  if (hasDatabase()) {
    const res = await sql("select * from rmv_content_reports order by created_at desc limit $1", [n]);
    return res.rows;
  }
  return [...getStore().contentReports]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, n);
}

export async function updateRmvContentReportStatus(reportId, status) {
  if (hasDatabase()) {
    await sql("update rmv_content_reports set status = $2 where id = $1", [reportId, status]);
    const res = await sql("select * from rmv_content_reports where id = $1", [reportId]);
    return res.rows[0] || null;
  }
  const r = getStore().contentReports.find((x) => x.id === reportId);
  if (!r) return null;
  r.status = status;
  return r;
}

export async function getReviewerProfile(userId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_reviewer_profiles where user_id = $1 limit 1", [userId]);
    if (res.rows[0]) return res.rows[0];
    return {
      user_id: userId,
      reviews_completed: 0,
      credibility_score: 0,
      specialties: "",
      bio: "",
      verified_expert: false,
    };
  }
  const db = getStore();
  const p = db.reviewerProfiles.find((x) => x.userId === userId);
  return {
    user_id: userId,
    reviews_completed: p?.reviewsCompleted ?? 0,
    credibility_score: p?.credibilityScore ?? 0,
    specialties: p?.specialties ?? "",
    bio: p?.bio ?? "",
    verified_expert: p?.verifiedExpert ?? false,
  };
}

export async function createAbCampaign({
  userId,
  title,
  variants,
  goals,
  reviewerTarget,
  templateSlug = "general",
  reviewMode = "full",
  hookSeconds = 10,
}) {
  if (!variants || !Array.isArray(variants) || variants.length < 2) {
    return { ok: false, error: "At least two variants are required" };
  }
  if (variants.length > 8) {
    return { ok: false, error: "Maximum eight variants" };
  }

  // Validate ownership and uniqueness BEFORE writing anything
  const seenVideoIds = new Set();
  const seenLabels = new Set();
  const normalizedVariants = [];
  for (const v of variants) {
    const vid = String(v.videoId || "").trim();
    const label = String(v.label || "").trim().slice(0, 32) || "Variant";
    if (!vid) return { ok: false, error: "Each variant must reference a video" };
    if (seenVideoIds.has(vid)) {
      return { ok: false, error: "Choose distinct videos for each A/B variant" };
    }
    const labelKey = label.toLowerCase();
    if (seenLabels.has(labelKey)) {
      return { ok: false, error: `Duplicate variant label: ${label}` };
    }
    seenVideoIds.add(vid);
    seenLabels.add(labelKey);
    normalizedVariants.push({ videoId: vid, label });
  }

  const videoIds = normalizedVariants.map((v) => v.videoId);
  let ownedVideoIds;
  if (hasDatabase()) {
    const ownedRes = await sql(
      "select id from rmv_videos where id = any($1::text[]) and user_id = $2",
      [videoIds, userId],
    );
    ownedVideoIds = new Set(ownedRes.rows.map((r) => r.id));
  } else {
    const db = getStore();
    ownedVideoIds = new Set(
      db.videos
        .filter((v) => seenVideoIds.has(v.id) && (v.userId === userId || v.user_id === userId))
        .map((v) => v.id),
    );
  }
  for (const v of normalizedVariants) {
    if (!ownedVideoIds.has(v.videoId)) {
      return { ok: false, error: `Video not found or not owned: ${v.videoId}` };
    }
  }

  const cid = createId("abc");
  const cleanTitle = String(title || "A/B test").slice(0, 200);
  const target = Math.min(500, Math.max(1, Number(reviewerTarget) || 10));
  const template_slug = String(templateSlug || "general").slice(0, 64);
  const review_mode = reviewMode === "hook" ? "hook" : "full";
  const hook_seconds = Math.min(120, Math.max(3, Number(hookSeconds) || 10));

  if (hasDatabase()) {
    return await withTransaction(async (txSql) => {
      await txSql("insert into rmv_ab_campaigns (id, user_id, title) values ($1,$2,$3)", [
        cid,
        userId,
        cleanTitle,
      ]);
      const out = [];
      for (const v of normalizedVariants) {
        const rrId = createId("req");
        await txSql(
          `insert into rmv_review_requests (id, video_id, user_id, goals, reviewer_target, status, template_slug, review_mode, hook_seconds, ab_campaign_id, ab_label, audience_json)
           values ($1,$2,$3,$4,$5,'open',$6,$7,$8,$9,$10,'{}'::jsonb)`,
          [
            rrId,
            v.videoId,
            userId,
            goals || "",
            target,
            template_slug,
            review_mode,
            hook_seconds,
            cid,
            v.label,
          ],
        );
        const varId = createId("abv");
        await txSql(
          "insert into rmv_ab_variants (id, campaign_id, video_id, label, review_request_id) values ($1,$2,$3,$4,$5)",
          [varId, cid, v.videoId, v.label, rrId],
        );
        out.push({ variantId: varId, videoId: v.videoId, label: v.label, reviewRequestId: rrId });
      }
      return { ok: true, campaignId: cid, variants: out };
    });
  }

  const db = getStore();
  db.abCampaigns.push({
    id: cid,
    user_id: userId,
    userId,
    title: cleanTitle,
    created_at: new Date().toISOString(),
  });
  const out = [];
  for (const v of normalizedVariants) {
    const rr = await createReviewRequest({
      userId,
      videoId: v.videoId,
      goals,
      reviewerTarget: target,
      templateSlug: template_slug,
      reviewMode: review_mode,
      hookSeconds: hook_seconds,
      abCampaignId: cid,
      abLabel: v.label,
    });
    const varId = createId("abv");
    db.abVariants.push({
      id: varId,
      campaign_id: cid,
      campaignId: cid,
      video_id: v.videoId,
      videoId: v.videoId,
      label: v.label,
      review_request_id: rr.id,
      reviewRequestId: rr.id,
      created_at: new Date().toISOString(),
    });
    out.push({ variantId: varId, videoId: v.videoId, label: v.label, reviewRequestId: rr.id });
  }
  return { ok: true, campaignId: cid, variants: out };
}

export async function listAbCampaignsForUser(userId, limit = 50) {
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  if (hasDatabase()) {
    const cRes = await sql(
      "select * from rmv_ab_campaigns where user_id = $1 order by created_at desc limit $2",
      [userId, n],
    );
    if (!cRes.rows.length) return [];
    const ids = cRes.rows.map((c) => c.id);
    const vRes = await sql(
      `select v.*, vid.title as video_title
       from rmv_ab_variants v
       left join rmv_videos vid on vid.id = v.video_id
       where v.campaign_id = any($1::text[])
       order by v.label asc`,
      [ids],
    );
    const byCamp = new Map();
    for (const v of vRes.rows) {
      if (!byCamp.has(v.campaign_id)) byCamp.set(v.campaign_id, []);
      byCamp.get(v.campaign_id).push(v);
    }
    return cRes.rows.map((row) => ({ ...row, variants: byCamp.get(row.id) || [] }));
  }
  const db = getStore();
  return db.abCampaigns
    .filter((c) => c.userId === userId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, n)
    .map((c) => ({
      ...c,
      variants: db.abVariants
        .filter((v) => v.campaignId === c.id)
        .sort((a, b) => a.label.localeCompare(b.label)),
    }));
}

export async function getAbCampaignWithInsight(campaignId, userId) {
  if (hasDatabase()) {
    const cRes = await sql("select * from rmv_ab_campaigns where id = $1 limit 1", [campaignId]);
    const campaign = cRes.rows[0];
    if (!campaign || campaign.user_id !== userId) return null;
    const vRes = await sql(
      `select v.*, vid.title as video_title
       from rmv_ab_variants v
       left join rmv_videos vid on vid.id = v.video_id
       where v.campaign_id = $1
       order by v.label asc`,
      [campaignId],
    );
    const reqIds = vRes.rows.map((v) => v.review_request_id).filter(Boolean);
    const revsByReq = new Map();
    if (reqIds.length) {
      const rRes = await sql(
        `select request_id, scores, keep_watching
         from rmv_reviews
         where request_id = any($1::text[])
         order by created_at desc
         limit 5000`,
        [reqIds],
      );
      for (const r of rRes.rows) {
        if (!revsByReq.has(r.request_id)) revsByReq.set(r.request_id, []);
        revsByReq.get(r.request_id).push(r);
      }
    }
    const variants = vRes.rows.map((v) => ({
      ...v,
      ...variantStatsFromReviews(revsByReq.get(v.review_request_id) || []),
    }));
    const ranked = variants
      .filter((x) => x.avgComposite != null)
      .sort((a, b) => b.avgComposite - a.avgComposite);
    const winner = ranked[0] || null;
    return {
      campaign,
      variants,
      suggestedWinner: winner
        ? { label: winner.label, avgComposite: winner.avgComposite, reviewCount: winner.reviewCount }
        : null,
      note: "Suggested winner uses mean 1-5 scores across hook, pacing, clarity, emotion, and conversion.",
    };
  }
  const db = getStore();
  const campaign = db.abCampaigns.find((x) => x.id === campaignId);
  if (!campaign || campaign.userId !== userId) return null;
  const vRows = db.abVariants
    .filter((x) => x.campaignId === campaignId)
    .sort((a, b) => a.label.localeCompare(b.label));
  const variants = vRows.map((v) => {
    const rid = v.reviewRequestId || v.review_request_id;
    const revs = db.reviews.filter((r) => r.requestId === rid);
    const stats = variantStatsFromReviews(
      revs.map((r) => ({ scores: r.scores, keep_watching: r.keep_watching || r.keepWatching })),
    );
    return { ...v, ...stats };
  });
  const ranked = variants
    .filter((x) => x.avgComposite != null)
    .sort((a, b) => b.avgComposite - a.avgComposite);
  const winner = ranked[0] || null;
  return {
    campaign,
    variants,
    suggestedWinner: winner
      ? { label: winner.label, avgComposite: winner.avgComposite, reviewCount: winner.reviewCount }
      : null,
    note: "Suggested winner uses mean 1-5 scores across dimensions when reviews include scores.",
  };
}

/**
 * Compute real empirical percentile for a request against other scored requests in the cohort.
 * Returns null percentile instead of fabricating numbers when cohort data is insufficient.
 */
export async function computeBenchmarkPercentileForRequest(requestId, category = "similar") {
  const ownReviews = await listReviewsForRequest(requestId, null);
  const ownStats = variantStatsFromReviews(ownReviews || []);
  if (ownStats.avgComposite === null) {
    return {
      percentile: null,
      avgComposite: null,
      sampleSize: 0,
      cohort: category || "similar",
      status: "insufficient_data",
      note: "Collect at least one scored review to compute cohort percentile.",
    };
  }

  const normCategory = String(category || "similar").trim().toLowerCase();
  const filterByCategory = Boolean(
    normCategory && normCategory !== "similar" && normCategory !== "all",
  );

  let cohortAverages = [];
  if (hasDatabase()) {
    const res = filterByCategory
      ? await sql(
          `select r.request_id, r.scores, r.keep_watching
           from rmv_reviews r
           join rmv_review_requests rr on rr.id = r.request_id
           join rmv_review_templates t on t.slug = coalesce(rr.template_slug, 'general')
           where lower(t.category) = $1
           order by r.created_at desc
           limit 2000`,
          [normCategory],
        )
      : await sql(
          `select request_id, scores, keep_watching from rmv_reviews order by created_at desc limit 2000`,
        );
    const byReq = new Map();
    for (const r of res.rows) {
      if (!byReq.has(r.request_id)) byReq.set(r.request_id, []);
      byReq.get(r.request_id).push(r);
    }
    for (const rows of byReq.values()) {
      const st = variantStatsFromReviews(rows);
      if (st.avgComposite !== null) cohortAverages.push(st.avgComposite);
    }
  } else {
    const db = getStore();
    let allowedReqIds = null;
    if (filterByCategory) {
      const slugToCategory = new Map(
        STATIC_REVIEW_TEMPLATES.map((t) => [t.slug, String(t.category || "").toLowerCase()]),
      );
      allowedReqIds = new Set(
        db.reviewRequests
          .filter((rr) => {
            const slug = rr.template_slug || rr.templateSlug || "general";
            return slugToCategory.get(slug) === normCategory;
          })
          .map((rr) => rr.id),
      );
    }
    const byReq = new Map();
    for (const r of db.reviews) {
      const rid = r.requestId || r.request_id;
      if (allowedReqIds && !allowedReqIds.has(rid)) continue;
      if (!byReq.has(rid)) byReq.set(rid, []);
      byReq.get(rid).push(r);
    }
    for (const rows of byReq.values()) {
      const st = variantStatsFromReviews(rows);
      if (st.avgComposite !== null) cohortAverages.push(st.avgComposite);
    }
  }

  if (cohortAverages.length < 3) {
    return {
      percentile: null,
      avgComposite: ownStats.avgComposite,
      sampleSize: cohortAverages.length,
      cohort: category || "similar",
      status: "insufficient_cohort",
      note: `Need at least 3 scored requests in cohort (currently ${cohortAverages.length}).`,
    };
  }

  const belowOrEqual = cohortAverages.filter((v) => v <= ownStats.avgComposite).length;
  const percentile = Math.round((belowOrEqual / cohortAverages.length) * 100);
  return {
    percentile,
    avgComposite: ownStats.avgComposite,
    sampleSize: cohortAverages.length,
    cohort: category || "similar",
    status: "computed",
  };
}

export async function getReviewVotesSummary(reviewIds = [], viewerUserId = "") {
  const cleanIds = [...new Set((reviewIds || []).map((id) => String(id || "").trim()).filter(Boolean))];
  const counts = new Map();
  const viewerVoted = new Set();
  if (cleanIds.length === 0) return { counts, viewerVoted };

  if (hasDatabase()) {
    const res = await sql(
      `select review_id, count(*)::int as c
       from rmv_review_votes
       where review_id = any($1::text[])
       group by review_id`,
      [cleanIds],
    );
    for (const row of res.rows) {
      counts.set(row.review_id, Number(row.c || 0));
    }
    if (viewerUserId) {
      const mine = await sql(
        `select review_id
         from rmv_review_votes
         where user_id = $1 and review_id = any($2::text[])`,
        [viewerUserId, cleanIds],
      );
      for (const row of mine.rows) {
        viewerVoted.add(row.review_id);
      }
    }
    return { counts, viewerVoted };
  }

  const db = getStore();
  const idSet = new Set(cleanIds);
  for (const v of db.reviewVotes || []) {
    if (!idSet.has(v.reviewId)) continue;
    counts.set(v.reviewId, (counts.get(v.reviewId) || 0) + 1);
    if (viewerUserId && v.userId === viewerUserId) {
      viewerVoted.add(v.reviewId);
    }
  }
  return { counts, viewerVoted };
}

export async function toggleReviewVote({ reviewId, userId }) {
  const cleanReviewId = String(reviewId || "").trim();
  const cleanUserId = String(userId || "").trim();
  if (!cleanReviewId || !cleanUserId) {
    return { ok: false, error: "Invalid review or user" };
  }

  if (hasDatabase()) {
    return withTransaction(async (txSql) => {
      const revRes = await txSql(
        "select id from rmv_reviews where id = $1 limit 1 for update",
        [cleanReviewId],
      );
      if (!revRes.rows[0]) return { ok: false, error: "Comment not found" };

      const deleted = await txSql(
        "delete from rmv_review_votes where review_id = $1 and user_id = $2 returning id",
        [cleanReviewId, cleanUserId],
      );
      let upvoted = false;
      if (deleted.rows.length > 0) {
        upvoted = false;
      } else {
        await txSql(
          `insert into rmv_review_votes (id, review_id, user_id)
           values ($1, $2, $3)
           on conflict (review_id, user_id) do nothing`,
          [createId("rvt"), cleanReviewId, cleanUserId],
        );
        upvoted = true;
      }
      const countRes = await txSql(
        "select count(*)::int as c from rmv_review_votes where review_id = $1",
        [cleanReviewId],
      );
      return { ok: true, upvoted, upvoteCount: Number(countRes.rows[0]?.c || 0) };
    });
  }

  const db = getStore();
  const rev = (db.reviews || []).find((r) => r.id === cleanReviewId);
  if (!rev) return { ok: false, error: "Comment not found" };
  db.reviewVotes = db.reviewVotes || [];
  const idx = db.reviewVotes.findIndex(
    (v) => v.reviewId === cleanReviewId && v.userId === cleanUserId,
  );
  let upvoted = false;
  if (idx >= 0) {
    db.reviewVotes.splice(idx, 1);
    upvoted = false;
  } else {
    db.reviewVotes.push({
      id: createId("rvt"),
      reviewId: cleanReviewId,
      userId: cleanUserId,
      createdAt: new Date().toISOString(),
    });
    upvoted = true;
  }
  const upvoteCount = db.reviewVotes.filter((v) => v.reviewId === cleanReviewId).length;
  return { ok: true, upvoted, upvoteCount };
}

/**
 * Checks whether a viewer can access a video (owner, admin, non-code-gated public/direct link,
 * persistent DB access grant, or signed HttpOnly unlock cookie).
 */
export async function checkVideoAccess({
  video,
  userId = "",
  isAdmin = false,
  unlockCookieValue = "",
}) {
  if (!video) {
    return { allowed: false, locked: false, isOwner: false, reason: "Video not found" };
  }
  const ownerId = video.user_id || video.userId || "";
  const cleanUserId = String(userId || "").trim();
  const isOwner = Boolean(cleanUserId && ownerId && ownerId === cleanUserId);

  if (isOwner || isAdmin) {
    return { allowed: true, locked: false, isOwner };
  }

  const isPublicVideo = Boolean(video.is_public || video.isPublic);
  const visibility = video.visibility || (isPublicVideo ? "public" : "private");
  const requireAccessCode =
    visibility === "private" && Boolean(video.require_access_code || video.requireAccessCode);

  if (!requireAccessCode) {
    return { allowed: true, locked: false, isOwner: false };
  }

  if (cleanUserId) {
    let hasGrant = false;
    if (hasDatabase()) {
      const res = await sql(
        "select id from rmv_video_access_grants where video_id = $1 and user_id = $2 limit 1",
        [video.id, cleanUserId],
      );
      hasGrant = res.rows.length > 0;
    } else {
      hasGrant = (getStore().videoAccessGrants || []).some(
        (g) => g.video_id === video.id && g.user_id === cleanUserId,
      );
    }
    if (hasGrant) {
      return { allowed: true, locked: false, isOwner: false };
    }
  }

  if (unlockCookieValue) {
    const parsed = verifyPrivateVideoUnlockToken(unlockCookieValue, video.id);
    if (parsed?.codeId) {
      let codeValid = false;
      if (hasDatabase()) {
        const res = await sql(
          `select id from rmv_video_access_codes
           where id = $1 and video_id = $2 and revoked_at is null
           limit 1`,
          [parsed.codeId, video.id],
        );
        codeValid = res.rows.length > 0;
      } else {
        codeValid = (getStore().videoAccessCodes || []).some(
          (c) => c.id === parsed.codeId && c.video_id === video.id && !c.revoked_at,
        );
      }
      if (codeValid) {
        return { allowed: true, locked: false, isOwner: false };
      }
    }
  }

  return {
    allowed: false,
    locked: true,
    isOwner: false,
    reason: "This private video requires a valid one-time access code.",
  };
}

export async function getVideoForReviewId(reviewId) {
  const cleanId = String(reviewId || "").trim();
  if (!cleanId) return null;
  if (hasDatabase()) {
    const res = await sql(
      `select v.*
       from rmv_reviews rev
       join rmv_review_requests req on req.id = rev.request_id
       join rmv_videos v on v.id = req.video_id
       where rev.id = $1
       limit 1`,
      [cleanId],
    );
    return res.rows[0] || null;
  }
  const db = getStore();
  const rev = (db.reviews || []).find((r) => r.id === cleanId);
  if (!rev) return null;
  const req = (db.reviewRequests || []).find((r) => r.id === (rev.requestId || rev.request_id));
  if (!req) return null;
  return (db.videos || []).find((v) => v.id === (req.videoId || req.video_id)) || null;
}
