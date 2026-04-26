import { hasDatabase, sql } from "./client";
import { createId, getStore } from "./memoryStore";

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

export async function createVideo({ userId, storageKey, blobUrl, title, description }) {
  const id = createId("vid");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_videos (id, user_id, storage_key, blob_url, title, description)
       values ($1,$2,$3,$4,$5,$6)`,
      [id, userId, storageKey, blobUrl || "", title, description || ""],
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
    created_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  getStore().videos.push(row);
  return row;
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

export async function createReviewRequest({ userId, videoId, goals, reviewerTarget }) {
  const id = createId("req");
  const target = Math.min(500, Math.max(1, Number(reviewerTarget) || 10));
  if (hasDatabase()) {
    await sql(
      `insert into rmv_review_requests (id, video_id, user_id, goals, reviewer_target, status)
       values ($1,$2,$3,$4,$5,'open')`,
      [id, videoId, userId, goals || "", target],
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
    created_at: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  getStore().reviewRequests.push(row);
  return row;
}

export async function listMyReviewRequests(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select r.*, v.title as video_title, v.blob_url as video_blob_url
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
      `select r.*, v.title as video_title, v.blob_url as video_blob_url, v.user_id as owner_user_id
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

export async function submitReview({ requestId, reviewerUserId, body }) {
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

  const id = createId("rev");
  if (hasDatabase()) {
    try {
      await sql(
        "insert into rmv_reviews (id, request_id, reviewer_user_id, body) values ($1,$2,$3,$4)",
        [id, requestId, reviewerUserId, body],
      );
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
    return { ok: true, reviewCount: n };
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
    createdAt: new Date().toISOString(),
  });
  const n = await countReviewsForRequest(requestId);
  const target = request.reviewer_target ?? request.reviewerTarget;
  if (n >= target) {
    const rr = db.reviewRequests.find((x) => x.id === requestId);
    if (rr) rr.status = "complete";
  }
  return { ok: true, reviewCount: n };
}

export async function listReviewsForRequest(requestId, ownerUserId) {
  const request = await getReviewRequestById(requestId);
  if (!request) return null;
  const ridUser = request.user_id || request.userId;
  if (ridUser !== ownerUserId) return null;

  if (hasDatabase()) {
    const res = await sql(
      `select rev.*, u.email as reviewer_email
       from rmv_reviews rev
       join rmv_users u on u.id = rev.reviewer_user_id
       where rev.request_id = $1
       order by rev.created_at asc`,
      [requestId],
    );
    return res.rows;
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
      };
    });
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
