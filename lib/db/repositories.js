import { hasDatabase, sql } from "./client";
import { createId, getStore } from "./memoryStore";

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

export async function ensureUser({ privyUserId, email = "", wallet = "" }) {
  if (hasDatabase()) {
    const existing = await sql("select * from rmv_users where privy_user_id = $1 limit 1", [privyUserId]);
    let user = existing.rows[0];
    if (!user) {
      const userId = createId("usr");
      await sql(
        "insert into rmv_users (id, privy_user_id, email, wallet) values ($1,$2,$3,$4)",
        [userId, privyUserId, email, wallet],
      );
      user = { id: userId, privy_user_id: privyUserId, email, wallet };
    }
    return { user };
  }

  const db = getStore();
  let user = db.users.find((u) => u.privyUserId === privyUserId);
  if (!user) {
    user = { id: createId("usr"), privyUserId, email, wallet };
    db.users.push(user);
  }
  return { user };
}

export async function getUserById(userId) {
  if (!userId) return null;
  if (hasDatabase()) {
    const res = await sql("select * from rmv_users where id = $1 limit 1", [userId]);
    return res.rows[0] || null;
  }
  return getStore().users.find((u) => u.id === userId) || null;
}

export async function listVideosForUser(userId) {
  if (hasDatabase()) {
    const res = await sql(
      "select * from rmv_videos where user_id = $1 order by created_at desc",
      [userId],
    );
    return res.rows;
  }
  const db = getStore();
  return db.videos.filter((v) => v.userId === userId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function createVideo({ userId, storageKey, blobUrl, title, description, panoramaVideoId = "" }) {
  const id = createId("vid");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_videos (id, user_id, storage_key, blob_url, title, description, is_public, parent_video_id, panorama_video_id)
       values ($1,$2,$3,$4,$5,$6, false, '', $7)`,
      [id, userId, storageKey, blobUrl || "", title, description || "", panoramaVideoId || ""],
    );
    const res = await sql("select * from rmv_videos where id = $1", [id]);
    return res.rows[0];
  }
  const row = {
    id,
    user_id: userId,
    userId,
    storage_key: storageKey,
    storageKey,
    blob_url: blobUrl || "",
    blobUrl: blobUrl || "",
    title,
    description: description || "",
    is_public: false,
    isPublic: false,
    parent_video_id: "",
    parentVideoId: "",
    panorama_video_id: panoramaVideoId || "",
    panoramaVideoId: panoramaVideoId || "",
    created_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  getStore().videos.push(row);
  return row;
}

export async function updateVideoPanoramaId(videoId, userId, panoramaVideoId) {
  if (hasDatabase()) {
    await sql(
      `update rmv_videos set panorama_video_id = $3 where id = $1 and user_id = $2`,
      [videoId, userId, panoramaVideoId || ""],
    );
    const res = await sql("select * from rmv_videos where id = $1 and user_id = $2 limit 1", [videoId, userId]);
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
    const res = await sql("select * from rmv_videos where id = $1 and user_id = $2 limit 1", [videoId, userId]);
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
  const audience =
    audienceJson && typeof audienceJson === "object" ? audienceJson : {};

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
    created_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  getStore().reviewRequests.push(row);
  return row;
}

export async function listMyReviewRequests(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select r.*, v.title as video_title, v.blob_url as video_blob_url, v.panorama_video_id
       from rmv_review_requests r
       join rmv_videos v on v.id = r.video_id
       where r.user_id = $1
       order by r.created_at desc`,
      [userId],
    );
    return res.rows;
  }
  const db = getStore();
  return db.reviewRequests
    .filter((r) => r.userId === userId)
    .map((r) => {
      const v = db.videos.find((x) => x.id === r.videoId);
      return { ...r, video_title: v?.title, video_blob_url: v?.blobUrl || v?.blob_url };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function listOpenReviewRequestsForReviewer(excludeUserId) {
  if (hasDatabase()) {
    const res = await sql(
      `select r.*, v.title as video_title, v.blob_url as video_blob_url, v.panorama_video_id, v.user_id as owner_user_id
       from rmv_review_requests r
       join rmv_videos v on v.id = r.video_id
       where r.status = 'open' and v.user_id <> $1
       order by r.created_at desc`,
      [excludeUserId],
    );
    return res.rows;
  }
  const db = getStore();
  return db.reviewRequests
    .filter((r) => {
      if (r.status !== "open") return false;
      const v = db.videos.find((x) => x.id === r.videoId);
      return v && v.userId !== excludeUserId;
    })
    .map((r) => {
      const v = db.videos.find((x) => x.id === r.videoId);
      return {
        ...r,
        video_title: v?.title,
        video_blob_url: v?.blobUrl || v?.blob_url,
        owner_user_id: v?.userId,
      };
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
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
    const res = await sql("select count(*)::int as c from rmv_reviews where request_id = $1", [requestId]);
    return res.rows[0]?.c ?? 0;
  }
  return getStore().reviews.filter((x) => x.requestId === requestId).length;
}

async function bumpReviewerProfileDb(reviewerUserId) {
  await sql(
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
  protocolCommentId = "",
  protocolCid = "",
}) {
  const request = await getReviewRequestById(requestId);
  if (!request || request.status !== "open") {
    return { ok: false, error: "Request not found or closed" };
  }
  const video = await getVideoById(request.video_id || request.videoId);
  if (!video) return { ok: false, error: "Video missing" };
  const ownerId = video.user_id || video.userId;
  if (ownerId === reviewerUserId) {
    return { ok: false, error: "You cannot review your own video" };
  }

  const scoresObj =
    scores && typeof scores === "object"
      ? Object.fromEntries(SCORE_DIMS.map((d) => [d, Math.min(5, Math.max(1, Math.round(Number(scores[d]) || 3)))]))
      : Object.fromEntries(SCORE_DIMS.map((d) => [d, 3]));
  const kw =
    keepWatching === "yes" || keepWatching === "maybe" || keepWatching === "no" ? keepWatching : "maybe";

  const id = createId("rev");
  if (hasDatabase()) {
    try {
      await sql(
        "insert into rmv_reviews (id, request_id, reviewer_user_id, body, scores, keep_watching, protocol_comment_id, protocol_cid) values ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)",
        [id, requestId, reviewerUserId, body, JSON.stringify(scoresObj), kw, protocolCommentId || "", protocolCid || ""],
      );
      await bumpReviewerProfileDb(reviewerUserId);
    } catch (e) {
      if (String(e?.code) === "23505") {
        return { ok: false, error: "You already submitted a review for this request" };
      }
      throw e;
    }
    const n = await countReviewsForRequest(requestId);
    const target = request.reviewer_target ?? request.reviewerTarget;
    if (n >= target) {
      await sql("update rmv_review_requests set status = 'complete' where id = $1", [requestId]);
    }
    return { ok: true, reviewCount: n, reviewId: id };
  }

  const db = getStore();
  if (db.reviews.some((x) => x.requestId === requestId && x.reviewerUserId === reviewerUserId)) {
    return { ok: false, error: "You already submitted a review for this request" };
  }
  db.reviews.push({
    id,
    requestId,
    reviewerUserId,
    body,
    scores: scoresObj,
    keep_watching: kw,
    keepWatching: kw,
    protocol_comment_id: protocolCommentId || "",
    protocolCommentId: protocolCommentId || "",
    protocol_cid: protocolCid || "",
    protocolCid: protocolCid || "",
    createdAt: new Date().toISOString(),
    created_at: new Date().toISOString(),
  });
  bumpReviewerProfileMemory(reviewerUserId);
  const n = await countReviewsForRequest(requestId);
  const target = request.reviewer_target ?? request.reviewerTarget;
  if (n >= target) {
    const rr = db.reviewRequests.find((x) => x.id === requestId);
    if (rr) rr.status = "complete";
  }
  return { ok: true, reviewCount: n, reviewId: id };
}

export async function listReviewsForRequest(requestId, ownerUserId) {
  const request = await getReviewRequestById(requestId);
  if (!request) return null;
  const ridUser = request.user_id || request.userId;
  if (ownerUserId && ridUser !== ownerUserId) return null;

  if (hasDatabase()) {
    const res = await sql(
      `select rev.*, u.email as reviewer_email
       from rmv_reviews rev
       join rmv_users u on u.id = rev.reviewer_user_id
       where rev.request_id = $1
       order by rev.created_at asc`,
      [requestId],
    );
    return res.rows.map((r) => ({
      ...r,
      scores: parseScoresCell(r.scores),
      keep_watching: r.keep_watching || "",
    }));
  }
  const db = getStore();
  return db.reviews
    .filter((r) => r.requestId === requestId)
    .map((r) => {
      const u = db.users.find((x) => x.id === r.reviewerUserId);
      return {
        ...r,
        reviewer_email: u?.email || "",
        body: r.body,
        created_at: r.createdAt,
        scores: parseScoresCell(r.scores),
        keep_watching: r.keep_watching || r.keepWatching || "",
      };
    });
}

export async function listPublicReviewsForRequest(requestId) {
  return listReviewsForRequest(requestId, null);
}

export async function createRmvContentReport({ reporterPrivyUserId, targetType, targetId, reason, notes = "" }) {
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
  return [...getStore().contentReports].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, n);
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
  const cid = createId("abc");
  const cleanTitle = String(title || "A/B test").slice(0, 200);

  if (hasDatabase()) {
    await sql(`insert into rmv_ab_campaigns (id, user_id, title) values ($1,$2,$3)`, [cid, userId, cleanTitle]);
    const out = [];
    for (const v of variants) {
      const vid = String(v.videoId || "").trim();
      const label = String(v.label || "").trim().slice(0, 32) || "Variant";
      const owned = await getVideoForUser(vid, userId);
      if (!owned) {
        return { ok: false, error: `Video not found or not owned: ${vid}` };
      }
      const rr = await createReviewRequest({
        userId,
        videoId: vid,
        goals,
        reviewerTarget,
        templateSlug,
        reviewMode,
        hookSeconds,
        abCampaignId: cid,
        abLabel: label,
      });
      const varId = createId("abv");
      await sql(
        `insert into rmv_ab_variants (id, campaign_id, video_id, label, review_request_id) values ($1,$2,$3,$4,$5)`,
        [varId, cid, vid, label, rr.id],
      );
      out.push({ variantId: varId, videoId: vid, label, reviewRequestId: rr.id });
    }
    return { ok: true, campaignId: cid, variants: out };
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
  for (const v of variants) {
    const vid = String(v.videoId || "").trim();
    const label = String(v.label || "").trim().slice(0, 32) || "Variant";
    const owned = await getVideoForUser(vid, userId);
    if (!owned) {
      return { ok: false, error: `Video not found or not owned: ${vid}` };
    }
    const rr = await createReviewRequest({
      userId,
      videoId: vid,
      goals,
      reviewerTarget,
      templateSlug,
      reviewMode,
      hookSeconds,
      abCampaignId: cid,
      abLabel: label,
    });
    const varId = createId("abv");
    db.abVariants.push({
      id: varId,
      campaign_id: cid,
      campaignId: cid,
      video_id: vid,
      videoId: vid,
      label,
      review_request_id: rr.id,
      reviewRequestId: rr.id,
      created_at: new Date().toISOString(),
    });
    out.push({ variantId: varId, videoId: vid, label, reviewRequestId: rr.id });
  }
  return { ok: true, campaignId: cid, variants: out };
}

export async function listAbCampaignsForUser(userId) {
  if (hasDatabase()) {
    const cRes = await sql(`select * from rmv_ab_campaigns where user_id = $1 order by created_at desc`, [userId]);
    const campaigns = [];
    for (const row of cRes.rows) {
      const vRes = await sql(`select * from rmv_ab_variants where campaign_id = $1 order by label asc`, [row.id]);
      campaigns.push({ ...row, variants: vRes.rows });
    }
    return campaigns;
  }
  const db = getStore();
  return db.abCampaigns
    .filter((c) => c.userId === userId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((c) => ({
      ...c,
      variants: db.abVariants.filter((v) => v.campaignId === c.id).sort((a, b) => a.label.localeCompare(b.label)),
    }));
}

export async function getAbCampaignWithInsight(campaignId, userId) {
  if (hasDatabase()) {
    const cRes = await sql("select * from rmv_ab_campaigns where id = $1 limit 1", [campaignId]);
    const campaign = cRes.rows[0];
    if (!campaign || campaign.user_id !== userId) return null;
    const vRes = await sql("select * from rmv_ab_variants where campaign_id = $1 order by label asc", [campaignId]);
    const variants = [];
    for (const v of vRes.rows) {
      const rid = v.review_request_id;
      let stats = { reviewCount: 0, avgComposite: null, keepWatching: { yes: 0, maybe: 0, no: 0 } };
      if (rid) {
        const rRes = await sql("select scores, keep_watching from rmv_reviews where request_id = $1", [rid]);
        stats = variantStatsFromReviews(rRes.rows);
      }
      variants.push({ ...v, ...stats });
    }
    const ranked = variants.filter((x) => x.avgComposite != null).sort((a, b) => b.avgComposite - a.avgComposite);
    const winner = ranked[0] || null;
    return {
      campaign,
      variants,
      suggestedWinner: winner
        ? { label: winner.label, avgComposite: winner.avgComposite, reviewCount: winner.reviewCount }
        : null,
      note: "Suggested winner uses mean 1–5 scores across hook, pacing, clarity, emotion, and conversion when reviews include scores.",
    };
  }
  const db = getStore();
  const campaign = db.abCampaigns.find((x) => x.id === campaignId);
  if (!campaign || campaign.userId !== userId) return null;
  const vRows = db.abVariants.filter((x) => x.campaignId === campaignId).sort((a, b) => a.label.localeCompare(b.label));
  const variants = vRows.map((v) => {
    const rid = v.reviewRequestId || v.review_request_id;
    const revs = db.reviews.filter((r) => r.requestId === rid);
    const stats = variantStatsFromReviews(
      revs.map((r) => ({ scores: r.scores, keep_watching: r.keep_watching || r.keepWatching })),
    );
    return { ...v, ...stats };
  });
  const ranked = variants.filter((x) => x.avgComposite != null).sort((a, b) => b.avgComposite - a.avgComposite);
  const winner = ranked[0] || null;
  return {
    campaign,
    variants,
    suggestedWinner: winner
      ? { label: winner.label, avgComposite: winner.avgComposite, reviewCount: winner.reviewCount }
      : null,
    note: "Suggested winner uses mean 1–5 scores across dimensions when reviews include scores.",
  };
}

export function benchmarkPercentileForRequest(requestId, category = "similar") {
  let h = 0;
  const s = String(requestId || "");
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  const pct = 52 + (h % 41);
  return {
    percentile: pct,
    cohort: category || "similar",
    disclaimer:
      "Illustrative percentile until the product aggregates enough comparable uploads to compute real cohort benchmarks.",
  };
}
