import { hasDatabase, sql } from "./client";
import { createId, getStore } from "./memoryStore";
import {
  getVideoForUser,
  getReviewRequestById,
  getVideoById,
} from "./repositories";
import { syncReviewOnChainProof, attestReviewOnChain } from "../onchain/reviewAttestation.js";
import { buildFeedbackProofPayload, hashFeedbackProof } from "../rmv/proof.js";

export async function getReviewById(reviewId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_reviews where id = $1 limit 1", [reviewId]);
    return res.rows[0] || null;
  }
  return getStore().reviews.find((r) => r.id === reviewId) || null;
}

function memberIdsParse(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") return [];
  try {
    const j = JSON.parse(String(raw || "[]"));
    return Array.isArray(j) ? j : [];
  } catch {
    return [];
  }
}

export async function listPublicVideos(limit = 50) {
  const n = Math.min(200, Math.max(1, Number(limit) || 50));
  if (hasDatabase()) {
    const res = await sql(
      `select id, title, description, blob_url, panorama_video_id, created_at, user_id from rmv_videos where is_public = true order by created_at desc limit $1`,
      [n],
    );
    return res.rows;
  }
  return getStore()
    .videos.filter((v) => v.is_public || v.isPublic)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, n)
    .map((v) => ({
      id: v.id,
      title: v.title,
      description: v.description,
      blob_url: v.blob_url || v.blobUrl,
      panorama_video_id: v.panorama_video_id || v.panoramaVideoId || "",
      created_at: v.created_at || v.createdAt,
      user_id: v.user_id || v.userId,
    }));
}

export async function updateVideoMeta({ userId, videoId, isPublic, parentVideoId }) {
  const owned = await getVideoForUser(videoId, userId);
  if (!owned) return { ok: false, error: "Video not found" };
  const pub =
    isPublic === undefined ? Boolean(owned.is_public ?? owned.isPublic) : Boolean(isPublic);
  const parent =
    parentVideoId === undefined
      ? String(owned.parent_video_id ?? owned.parentVideoId ?? "")
      : String(parentVideoId).slice(0, 64);
  if (hasDatabase()) {
    await sql(`update rmv_videos set is_public = $2, parent_video_id = $3 where id = $1`, [
      videoId,
      pub,
      parent,
    ]);
    const res = await sql("select * from rmv_videos where id = $1", [videoId]);
    return { ok: true, video: res.rows[0] };
  }
  const v = getStore().videos.find((x) => x.id === videoId && x.userId === userId);
  if (!v) return { ok: false, error: "Video not found" };
  v.is_public = pub;
  v.isPublic = pub;
  v.parent_video_id = parent;
  v.parentVideoId = parent;
  return { ok: true, video: v };
}

export async function upsertReviewerBio({ userId, bio, specialties }) {
  const b = String(bio || "").slice(0, 4000);
  const sp = String(specialties || "").slice(0, 2000);
  if (hasDatabase()) {
    await sql(
      `insert into rmv_reviewer_profiles (user_id, bio, specialties, reviews_completed, credibility_score, updated_at)
       values ($1,$2,$3,0,0,now())
       on conflict (user_id) do update set bio = excluded.bio, specialties = excluded.specialties, updated_at = now()`,
      [userId, b, sp],
    );
    const res = await sql("select * from rmv_reviewer_profiles where user_id = $1", [userId]);
    return res.rows[0];
  }
  const db = getStore();
  let p = db.reviewerProfiles.find((x) => x.userId === userId);
  if (!p) {
    p = { userId, reviewsCompleted: 0, credibilityScore: 0, bio: b, specialties: sp };
    db.reviewerProfiles.push(p);
  } else {
    p.bio = b;
    p.specialties = sp;
  }
  return {
    user_id: userId,
    bio: b,
    specialties: sp,
    reviews_completed: p.reviewsCompleted ?? 0,
    credibility_score: p.credibilityScore ?? 0,
  };
}

export async function createThumbnailTitleTest({ userId, title, goals, reviewerTarget, variants }) {
  if (!variants || variants.length < 2 || variants.length > 6) {
    return { ok: false, error: "Provide 2–6 variants (thumbnail URL + headline each)." };
  }
  const tid = createId("ttt");
  const target = Math.min(500, Math.max(1, Number(reviewerTarget) || 10));
  if (hasDatabase()) {
    await sql(
      `insert into rmv_tt_tests (id, user_id, title, goals, reviewer_target, status) values ($1,$2,$3,$4,$5,'open')`,
      [tid, userId, String(title || "Click test").slice(0, 200), String(goals || "").slice(0, 8000), target],
    );
    const vids = [];
    for (const v of variants) {
      const vid = createId("ttv");
      await sql(
        `insert into rmv_tt_variants (id, test_id, label, thumbnail_url, headline) values ($1,$2,$3,$4,$5)`,
        [
          vid,
          tid,
          String(v.label || "V").slice(0, 32),
          String(v.thumbnailUrl || "").slice(0, 4000),
          String(v.headline || "").slice(0, 500),
        ],
      );
      vids.push({ id: vid, label: v.label });
    }
    const res = await sql("select * from rmv_tt_tests where id = $1", [tid]);
    return { ok: true, test: res.rows[0], variantIds: vids };
  }
  const db = getStore();
  db.ttTests.push({
    id: tid,
    user_id: userId,
    userId,
    title: String(title || "Click test").slice(0, 200),
    goals: String(goals || "").slice(0, 8000),
    reviewer_target: target,
    reviewerTarget: target,
    status: "open",
    created_at: new Date().toISOString(),
  });
  const vids = [];
  for (const v of variants) {
    const vid = createId("ttv");
    db.ttVariants.push({
      id: vid,
      test_id: tid,
      testId: tid,
      label: String(v.label || "V").slice(0, 32),
      thumbnail_url: String(v.thumbnailUrl || "").slice(0, 4000),
      headline: String(v.headline || "").slice(0, 500),
    });
    vids.push({ id: vid, label: v.label });
  }
  return { ok: true, test: { id: tid }, variantIds: vids };
}

async function countTtResponses(testId) {
  if (hasDatabase()) {
    const res = await sql("select count(*)::int as c from rmv_tt_responses where test_id = $1", [testId]);
    return res.rows[0]?.c ?? 0;
  }
  return getStore().ttResponses.filter((x) => x.testId === testId || x.test_id === testId).length;
}

export async function listMyThumbnailTests(userId) {
  if (hasDatabase()) {
    const res = await sql(`select * from rmv_tt_tests where user_id = $1 order by created_at desc`, [userId]);
    const rows = [];
    for (const t of res.rows) {
      const v = await sql(`select * from rmv_tt_variants where test_id = $1 order by label`, [t.id]);
      const c = await countTtResponses(t.id);
      rows.push({ ...t, variants: v.rows, response_count: c });
    }
    return rows;
  }
  const db = getStore();
  return db.ttTests
    .filter((t) => t.userId === userId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((t) => ({
      ...t,
      variants: db.ttVariants.filter((v) => v.testId === t.id),
      response_count: db.ttResponses.filter((r) => r.testId === t.id).length,
    }));
}

export async function listOpenThumbnailTestsForReviewer(excludeUserId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_tt_tests where status = 'open' and user_id <> $1 order by created_at desc`,
      [excludeUserId],
    );
    const out = [];
    for (const t of res.rows) {
      const v = await sql(`select * from rmv_tt_variants where test_id = $1 order by label`, [t.id]);
      const c = await countTtResponses(t.id);
      if (c < (t.reviewer_target || 10)) out.push({ ...t, variants: v.rows, response_count: c });
    }
    return out;
  }
  const db = getStore();
  return db.ttTests
    .filter((t) => t.status === "open" && t.userId !== excludeUserId)
    .map((t) => {
      const c = db.ttResponses.filter((r) => r.testId === t.id).length;
      return {
        ...t,
        variants: db.ttVariants.filter((v) => v.testId === t.id),
        response_count: c,
      };
    })
    .filter((t) => t.response_count < (t.reviewer_target || t.reviewerTarget || 10))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

export async function submitThumbnailTestResponse({ testId, reviewerUserId, pickedVariantId, body }) {
  const text = String(body || "").trim();
  if (text.length < 5) return { ok: false, error: "Response too short" };
  if (hasDatabase()) {
    const tRes = await sql("select * from rmv_tt_tests where id = $1 limit 1", [testId]);
    const test = tRes.rows[0];
    if (!test || test.status !== "open") return { ok: false, error: "Test not found" };
    if (test.user_id === reviewerUserId) return { ok: false, error: "You cannot respond to your own test" };
    const vRes = await sql("select id from rmv_tt_variants where id = $1 and test_id = $2 limit 1", [
      pickedVariantId,
      testId,
    ]);
    if (!vRes.rows[0]) return { ok: false, error: "Invalid variant" };
    const rid = createId("ttr");
    try {
      await sql(
        `insert into rmv_tt_responses (id, test_id, reviewer_user_id, picked_variant_id, body) values ($1,$2,$3,$4,$5)`,
        [rid, testId, reviewerUserId, pickedVariantId, text],
      );
    } catch (e) {
      if (String(e?.code) === "23505") return { ok: false, error: "Already responded" };
      throw e;
    }
    const c = await countTtResponses(testId);
    const target = test.reviewer_target || 10;
    if (c >= target) await sql(`update rmv_tt_tests set status = 'complete' where id = $1`, [testId]);
    return { ok: true, responseCount: c };
  }
  const db = getStore();
  const test = db.ttTests.find((x) => x.id === testId);
  if (!test || test.status !== "open") return { ok: false, error: "Test not found" };
  if (test.userId === reviewerUserId) return { ok: false, error: "You cannot respond to your own test" };
  const variant = db.ttVariants.find((x) => x.id === pickedVariantId && x.testId === testId);
  if (!variant) return { ok: false, error: "Invalid variant" };
  if (db.ttResponses.some((x) => x.testId === testId && x.reviewerUserId === reviewerUserId)) {
    return { ok: false, error: "Already responded" };
  }
  const rid = createId("ttr");
  db.ttResponses.push({
    id: rid,
    testId,
    reviewerUserId,
    pickedVariantId,
    body: text,
  });
  const c = db.ttResponses.filter((x) => x.testId === testId).length;
  const target = test.reviewerTarget || test.reviewer_target || 10;
  if (c >= target) test.status = "complete";
  return { ok: true, responseCount: c };
}

export async function createBounty({ creatorUserId, reviewRequestId, amountCents, minTopPercentile }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req || (req.user_id || req.userId) !== creatorUserId) return { ok: false, error: "Not your request" };
  const id = createId("bty");
  const cents = Math.min(1_000_000_000, Math.max(0, Number(amountCents) || 0));
  const pct = Math.min(50, Math.max(1, Number(minTopPercentile) || 10));
  if (hasDatabase()) {
    await sql(
      `insert into rmv_bounties (id, review_request_id, creator_user_id, amount_cents, min_top_percentile, status) values ($1,$2,$3,$4,$5,'listed')`,
      [id, reviewRequestId, creatorUserId, cents, pct],
    );
    return { ok: true, bountyId: id };
  }
  getStore().bounties.push({
    id,
    review_request_id: reviewRequestId,
    creatorUserId,
    amount_cents: cents,
    min_top_percentile: pct,
    status: "listed",
  });
  return { ok: true, bountyId: id };
}

export async function placeAuctionBid({ reviewRequestId, bidderUserId, bidCents, note }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req) return { ok: false, error: "Request not found" };
  const vid = await getVideoById(req.video_id || req.videoId);
  const owner = vid?.user_id || vid?.userId;
  if (owner === bidderUserId) return { ok: false, error: "Owner cannot bid" };
  const id = createId("auc");
  const cents = Math.min(1_000_000_000, Math.max(0, Number(bidCents) || 0));
  if (hasDatabase()) {
    await sql(
      `insert into rmv_auction_bids (id, review_request_id, bidder_user_id, bid_cents, note) values ($1,$2,$3,$4,$5)`,
      [id, reviewRequestId, bidderUserId, cents, String(note || "").slice(0, 500)],
    );
    return { ok: true, bidId: id };
  }
  getStore().auctionBids.push({
    id,
    reviewRequestId,
    bidderUserId,
    bid_cents: cents,
    note: String(note || "").slice(0, 500),
  });
  return { ok: true, bidId: id };
}

export async function listAuctionBids(reviewRequestId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_auction_bids where review_request_id = $1 order by bid_cents desc, created_at desc`,
      [reviewRequestId],
    );
    return res.rows;
  }
  return getStore()
    .auctionBids.filter((x) => x.reviewRequestId === reviewRequestId)
    .sort((a, b) => (b.bid_cents || 0) - (a.bid_cents || 0));
}

export async function upsertSubscriptionPlan({ creatorUserId, name, monthlyCents, reviewsQuota }) {
  const id = createId("sub");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_subscription_plans (id, creator_user_id, name, monthly_cents, reviews_quota, active) values ($1,$2,$3,$4,$5,true)`,
      [
        id,
        creatorUserId,
        String(name || "Pool").slice(0, 120),
        Math.max(0, Number(monthlyCents) || 0),
        Math.min(500, Math.max(1, Number(reviewsQuota) || 10)),
      ],
    );
    return { ok: true, planId: id };
  }
  getStore().subscriptionPlans.push({
    id,
    creatorUserId,
    name: String(name || "Pool").slice(0, 120),
    monthly_cents: Math.max(0, Number(monthlyCents) || 0),
    reviews_quota: Math.min(500, Math.max(1, Number(reviewsQuota) || 10)),
    active: true,
  });
  return { ok: true, planId: id };
}

export async function listMySubscriptionPlans(userId) {
  if (hasDatabase()) {
    const res = await sql(`select * from rmv_subscription_plans where creator_user_id = $1 order by created_at desc`, [
      userId,
    ]);
    return res.rows;
  }
  return getStore().subscriptionPlans.filter((p) => p.creatorUserId === userId);
}

export async function createStakeRecord({ userId, contextType, contextId, amountLabel }) {
  const id = createId("stk");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_stakes (id, user_id, context_type, context_id, amount_label, status) values ($1,$2,$3,$4,$5,'recorded')`,
      [id, userId, String(contextType).slice(0, 32), String(contextId).slice(0, 128), String(amountLabel).slice(0, 120)],
    );
    return { ok: true, stakeId: id, note: "Off-chain record only — no tokens moved." };
  }
  getStore().stakes.push({
    id,
    userId,
    contextType,
    contextId,
    amountLabel: String(amountLabel).slice(0, 120),
    status: "recorded",
  });
  return { ok: true, stakeId: id, note: "Off-chain record only — no tokens moved." };
}

export async function listStakesForUser(userId) {
  if (hasDatabase()) {
    const res = await sql(`select * from rmv_stakes where user_id = $1 order by created_at desc limit 100`, [userId]);
    return res.rows;
  }
  return getStore().stakes.filter((s) => s.userId === userId);
}

export async function createFeedbackNftStub({ reviewId, requesterUserId, reviewerWallet = "" }) {
  if (hasDatabase()) {
    const r = await sql("select * from rmv_reviews where id = $1 limit 1", [reviewId]);
    const row = r.rows[0];
    if (!row || row.reviewer_user_id !== requesterUserId) {
      return { ok: false, error: "Only the reviewer who wrote the review can mint a stub for it." };
    }
    const protocolCommentId = row.protocol_comment_id || "";
    const synced = protocolCommentId
      ? await syncReviewOnChainProof({ reviewId, protocolCommentId })
      : { ok: false };
    const payload = buildFeedbackProofPayload({
      reviewId,
      reviewerUserId: requesterUserId,
      body: row.body,
      scores: row.scores,
      keepWatching: row.keep_watching,
      createdAt: row.created_at,
    });
    const contentHash = hashFeedbackProof(payload);
    const attestation = reviewerWallet
      ? await attestReviewOnChain({ reviewId, reviewerWallet, contentHash })
      : { skipped: true };
    const mintTx = attestation.attestationTx || synced.solanaTx || "";
    const mintStatus = mintTx ? "on_chain_attestation" : synced.ok ? "protocol_committed" : "off_chain_stub";
    const id = createId("nft");
    try {
      await sql(
        `insert into rmv_feedback_nfts (id, review_id, mint_status, metadata_uri, mint_tx, mint_address)
         values ($1,$2,$3,$4,$5,$6)`,
        [
          id,
          reviewId,
          mintStatus,
          `https://ratemyvideo.xyz/review-requests/${row.request_id}#review-${reviewId}`,
          mintTx,
          synced.solanaRecord || "",
        ],
      );
      if (synced.ok) {
        await sql(
          `update rmv_reviews set commitment_status = $2, solana_commit_tx = $3, solana_record_pubkey = $4, attestation_tx = $5 where id = $1`,
          [reviewId, synced.commitmentStatus, synced.solanaTx, synced.solanaRecord, mintTx],
        );
      }
    } catch (e) {
      if (String(e?.code) === "23505") return { ok: false, error: "Stub already exists for this review" };
      throw e;
    }
    return {
      ok: true,
      nftId: id,
      mintStatus,
      mintTx,
      protocol: synced.ok ? synced : null,
      note: mintTx
        ? "Feedback NFT record linked to on-chain attestation tx."
        : "Proof synced from Comment Protocol when available.",
    };
  }
  const db = getStore();
  const row = db.reviews.find((x) => x.id === reviewId);
  if (!row || row.reviewerUserId !== requesterUserId) {
    return { ok: false, error: "Only the reviewer who wrote the review can mint a stub for it." };
  }
  if (db.feedbackNfts.some((x) => x.reviewId === reviewId)) {
    return { ok: false, error: "Stub already exists for this review" };
  }
  const id = createId("nft");
  db.feedbackNfts.push({ id, reviewId, mint_status: "off_chain_stub" });
  return { ok: true, nftId: id, note: "Off-chain placeholder — not a deployed NFT contract." };
}

export async function createPredictionMarket({ ownerUserId, reviewRequestId, question }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req || (req.user_id || req.userId) !== ownerUserId) return { ok: false, error: "Not your request" };
  const id = createId("pdm");
  const q = String(question || "Will this video outperform median engagement?").slice(0, 500);
  if (hasDatabase()) {
    await sql(
      `insert into rmv_prediction_markets (id, review_request_id, question, yes_pool, no_pool) values ($1,$2,$3,0,0)`,
      [id, reviewRequestId, q],
    );
    return { ok: true, marketId: id };
  }
  getStore().predictionMarkets.push({ id, reviewRequestId, question: q, yes_pool: 0, no_pool: 0 });
  return { ok: true, marketId: id };
}

export async function tradePrediction({ marketId, userId, side, units }) {
  const u = Math.min(1000, Math.max(1, Number(units) || 1));
  const s = side === "no" ? "no" : "yes";
  const id = createId("pdt");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_prediction_trades (id, market_id, user_id, side, units) values ($1,$2,$3,$4,$5)`,
      [id, marketId, userId, s, u],
    );
    if (s === "yes") {
      await sql(`update rmv_prediction_markets set yes_pool = yes_pool + $2 where id = $1`, [marketId, u]);
    } else {
      await sql(`update rmv_prediction_markets set no_pool = no_pool + $2 where id = $1`, [marketId, u]);
    }
    const m = await sql("select * from rmv_prediction_markets where id = $1", [marketId]);
    return { ok: true, market: m.rows[0], note: "Toy points pool — not real money." };
  }
  const db = getStore();
  const m = db.predictionMarkets.find((x) => x.id === marketId);
  if (!m) return { ok: false, error: "Market not found" };
  db.predictionTrades.push({ id, marketId, userId, side: s, units: u });
  if (s === "yes") m.yes_pool = (m.yes_pool || 0) + u;
  else m.no_pool = (m.no_pool || 0) + u;
  return { ok: true, market: m, note: "Toy points pool — not real money." };
}

export async function getPredictionMarket(marketId) {
  if (hasDatabase()) {
    const m = await sql("select * from rmv_prediction_markets where id = $1", [marketId]);
    const t = await sql("select * from rmv_prediction_trades where market_id = $1 order by created_at desc limit 50", [
      marketId,
    ]);
    return { market: m.rows[0] || null, recentTrades: t.rows };
  }
  const db = getStore();
  const m = db.predictionMarkets.find((x) => x.id === marketId);
  return {
    market: m || null,
    recentTrades: db.predictionTrades.filter((x) => x.marketId === marketId).slice(-50),
  };
}

export async function insertFeedbackProof({ reviewId, contentHash, attestation }) {
  if (hasDatabase()) {
    await sql(
      `insert into rmv_feedback_proofs (review_id, content_hash, attestation) values ($1,$2,$3::jsonb)
       on conflict (review_id) do update set content_hash = excluded.content_hash, attestation = excluded.attestation, created_at = now()`,
      [reviewId, contentHash, JSON.stringify(attestation || {})],
    );
    return { ok: true };
  }
  const db = getStore();
  const ex = db.feedbackProofs.find((x) => x.reviewId === reviewId);
  const row = { reviewId, contentHash, attestation: attestation || {} };
  if (ex) Object.assign(ex, row);
  else db.feedbackProofs.push(row);
  return { ok: true };
}

export async function createLiveSession({ hostUserId, reviewRequestId }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req) return { ok: false, error: "Request not found" };
  const owner = req.user_id || req.userId;
  if (owner !== hostUserId) return { ok: false, error: "Only the creator can open a live session for this request" };
  const id = createId("liv");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_live_sessions (id, review_request_id, host_user_id, status) values ($1,$2,$3,'open')`,
      [id, reviewRequestId, hostUserId],
    );
    return { ok: true, sessionId: id, note: "Polling-based chat — connect WebSockets later for true realtime." };
  }
  getStore().liveSessions.push({
    id,
    reviewRequestId,
    hostUserId,
    status: "open",
    created_at: new Date().toISOString(),
  });
  return { ok: true, sessionId: id, note: "Polling-based chat — connect WebSockets later for true realtime." };
}

export async function findLiveSessionForRequest(reviewRequestId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_live_sessions where review_request_id = $1 and status = 'open' order by created_at desc limit 1`,
      [reviewRequestId],
    );
    return res.rows[0] || null;
  }
  return (
    getStore()
      .liveSessions.filter((s) => s.reviewRequestId === reviewRequestId && s.status === "open")
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] || null
  );
}

export async function appendLiveMessage({ sessionId, userId, body }) {
  const text = String(body || "").trim().slice(0, 4000);
  if (text.length < 1) return { ok: false, error: "Empty message" };
  const id = createId("lvm");
  if (hasDatabase()) {
    await sql(`insert into rmv_live_messages (id, session_id, user_id, body) values ($1,$2,$3,$4)`, [
      id,
      sessionId,
      userId,
      text,
    ]);
    return { ok: true, messageId: id };
  }
  getStore().liveMessages.push({ id, sessionId, userId, body: text, created_at: new Date().toISOString() });
  return { ok: true, messageId: id };
}

export async function listLiveMessages(sessionId, limit = 100) {
  const n = Math.min(500, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_live_messages where session_id = $1 order by created_at asc limit $2`,
      [sessionId, n],
    );
    return res.rows;
  }
  return getStore()
    .liveMessages.filter((m) => m.sessionId === sessionId)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .slice(-n);
}

export async function getOrCreateChatThread({ userId, otherUserId, reviewRequestId }) {
  const other = String(otherUserId || "").trim();
  if (!other || other === userId) return { ok: false, error: "Invalid peer" };
  const rid = String(reviewRequestId || "").trim();
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_chat_threads where
        ((user_a = $1 and user_b = $2) or (user_a = $2 and user_b = $1))
        and coalesce(review_request_id,'') = $3
        limit 1`,
      [userId, other, rid],
    );
    if (res.rows[0]) return { ok: true, thread: res.rows[0] };
    const id = createId("cht");
    await sql(
      `insert into rmv_chat_threads (id, user_a, user_b, review_request_id) values ($1,$2,$3,$4)`,
      [id, userId, other, rid],
    );
    const ins = await sql("select * from rmv_chat_threads where id = $1", [id]);
    return { ok: true, thread: ins.rows[0] };
  }
  const db = getStore();
  let t = db.chatThreads.find(
    (x) =>
      ((x.userA === userId && x.userB === other) || (x.userA === other && x.userB === userId)) &&
      (x.reviewRequestId || "") === rid,
  );
  if (t) return { ok: true, thread: t };
  const id = createId("cht");
  t = { id, userA: userId, userB: other, reviewRequestId: rid, created_at: new Date().toISOString() };
  db.chatThreads.push(t);
  return { ok: true, thread: t };
}

export async function appendChatMessage({ threadId, fromUserId, body }) {
  const text = String(body || "").trim().slice(0, 8000);
  if (text.length < 1) return { ok: false, error: "Empty" };
  const id = createId("chm");
  if (hasDatabase()) {
    await sql(`insert into rmv_chat_messages (id, thread_id, from_user_id, body) values ($1,$2,$3,$4)`, [
      id,
      threadId,
      fromUserId,
      text,
    ]);
    return { ok: true, messageId: id };
  }
  getStore().chatMessages.push({ id, threadId, fromUserId, body: text });
  return { ok: true, messageId: id };
}

export async function listChatMessages(threadId, userId) {
  if (hasDatabase()) {
    const th = await sql("select * from rmv_chat_threads where id = $1 limit 1", [threadId]);
    const t = th.rows[0];
    if (!t || (t.user_a !== userId && t.user_b !== userId)) return null;
    const res = await sql(`select * from rmv_chat_messages where thread_id = $1 order by created_at asc limit 500`, [
      threadId,
    ]);
    return res.rows;
  }
  const db = getStore();
  const t = db.chatThreads.find((x) => x.id === threadId);
  if (!t || (t.userA !== userId && t.userB !== userId)) return null;
  return db.chatMessages.filter((m) => m.threadId === threadId);
}

export async function listChatThreadsForUser(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_chat_threads where user_a = $1 or user_b = $1 order by created_at desc limit 50`,
      [userId],
    );
    return res.rows;
  }
  return getStore().chatThreads.filter((t) => t.userA === userId || t.userB === userId);
}

export async function createGroupRoom({ creatorUserId, slug, title, reviewRequestId }) {
  const s = String(slug || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .slice(0, 48);
  if (s.length < 3) return { ok: false, error: "Slug too short" };
  const id = createId("grp");
  const mids = JSON.stringify([creatorUserId]);
  if (hasDatabase()) {
    try {
      await sql(
        `insert into rmv_group_rooms (id, slug, title, review_request_id, created_by, member_ids) values ($1,$2,$3,$4,$5,$6::jsonb)`,
        [id, s, String(title || "Room").slice(0, 200), String(reviewRequestId || "").slice(0, 64), creatorUserId, mids],
      );
    } catch (e) {
      if (String(e?.code) === "23505") return { ok: false, error: "Slug already taken" };
      throw e;
    }
    return { ok: true, roomId: id, slug: s };
  }
  const db = getStore();
  if (db.groupRooms.some((r) => r.slug === s)) return { ok: false, error: "Slug already taken" };
  db.groupRooms.push({
    id,
    slug: s,
    title: String(title || "Room").slice(0, 200),
    reviewRequestId: String(reviewRequestId || ""),
    createdBy: creatorUserId,
    member_ids: [creatorUserId],
  });
  return { ok: true, roomId: id, slug: s };
}

export async function joinGroupRoom({ slug, userId }) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_group_rooms where slug = $1 limit 1", [slug]);
    const room = res.rows[0];
    if (!room) return { ok: false, error: "Room not found" };
    const ids = memberIdsParse(room.member_ids);
    if (!ids.includes(userId)) {
      ids.push(userId);
      await sql(`update rmv_group_rooms set member_ids = $2::jsonb where id = $1`, [room.id, JSON.stringify(ids)]);
    }
    return { ok: true, roomId: room.id, memberCount: ids.length };
  }
  const room = getStore().groupRooms.find((r) => r.slug === slug);
  if (!room) return { ok: false, error: "Room not found" };
  const ids = Array.isArray(room.member_ids) ? [...room.member_ids] : [];
  if (!ids.includes(userId)) ids.push(userId);
  room.member_ids = ids;
  return { ok: true, roomId: room.id, memberCount: ids.length };
}

export async function registerAgentWebhook({ userId, url, events }) {
  const id = createId("agt");
  if (hasDatabase()) {
    await sql(`insert into rmv_agent_webhooks (id, user_id, url, events) values ($1,$2,$3,$4)`, [
      id,
      userId,
      String(url || "").slice(0, 2000),
      String(events || "review.completed").slice(0, 500),
    ]);
    return { ok: true, webhookId: id };
  }
  getStore().agentWebhooks.push({
    id,
    userId,
    url: String(url || "").slice(0, 2000),
    events: String(events || "review.completed").slice(0, 500),
  });
  return { ok: true, webhookId: id };
}

export async function listAgentWebhooks(userId) {
  if (hasDatabase()) {
    const res = await sql(`select * from rmv_agent_webhooks where user_id = $1 order by created_at desc limit 20`, [
      userId,
    ]);
    return res.rows;
  }
  return getStore().agentWebhooks.filter((w) => w.userId === userId);
}

/** Fire-and-forget HTTP hooks for autonomous agents (best-effort). */
export async function dispatchReviewCompletedForRequest(reviewRequestId, payload) {
  try {
    const req = await getReviewRequestById(reviewRequestId);
    if (!req) return;
    const uid = req.user_id || req.userId;
    const hooks = hasDatabase()
      ? (await sql(`select url from rmv_agent_webhooks where user_id = $1 limit 20`, [uid])).rows
      : getStore().agentWebhooks.filter((h) => h.userId === uid);
    const body = JSON.stringify({ event: "review.completed", reviewRequestId, ...payload });
    for (const h of hooks) {
      const url = h.url;
      if (url && /^https?:\/\//i.test(url)) {
        fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch(() => {});
      }
    }
  } catch {
    /* ignore */
  }
}

export async function createVideoIteration({ ownerUserId, videoId, notes, readinessSnapshot }) {
  const owned = await getVideoForUser(videoId, ownerUserId);
  if (!owned) return { ok: false, error: "Video not found" };
  const id = createId("itn");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_video_iterations (id, owner_user_id, video_id, notes, readiness_snapshot) values ($1,$2,$3,$4,$5)`,
      [
        id,
        ownerUserId,
        videoId,
        String(notes || "").slice(0, 8000),
        readinessSnapshot != null ? Number(readinessSnapshot) : null,
      ],
    );
    return { ok: true, iterationId: id };
  }
  getStore().videoIterations.push({
    id,
    ownerUserId,
    videoId,
    notes: String(notes || "").slice(0, 8000),
    readiness_snapshot: readinessSnapshot != null ? Number(readinessSnapshot) : null,
    created_at: new Date().toISOString(),
  });
  return { ok: true, iterationId: id };
}

export async function listVideoIterations(ownerUserId) {
  if (hasDatabase()) {
    const res = await sql(
      `select i.*, v.title as video_title from rmv_video_iterations i join rmv_videos v on v.id = i.video_id where i.owner_user_id = $1 order by i.created_at desc`,
      [ownerUserId],
    );
    return res.rows;
  }
  const db = getStore();
  return db.videoIterations
    .filter((i) => i.ownerUserId === ownerUserId)
    .map((i) => {
      const v = db.videos.find((x) => x.id === i.videoId);
      return { ...i, video_title: v?.title };
    })
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

export async function listReviewerLeaderboard(limit = 30) {
  const n = Math.min(100, Math.max(1, Number(limit) || 30));
  if (hasDatabase()) {
    const res = await sql(
      `select p.*, u.email from rmv_reviewer_profiles p join rmv_users u on u.id = p.user_id
       order by p.reviews_completed desc, p.credibility_score desc nulls last limit $1`,
      [n],
    );
    return res.rows;
  }
  return [...getStore().reviewerProfiles]
    .map((p) => {
      const u = getStore().users.find((x) => x.id === p.userId);
      return {
        user_id: p.userId,
        reviews_completed: p.reviewsCompleted,
        credibility_score: p.credibilityScore,
        bio: p.bio || "",
        specialties: p.specialties || "",
        email: u?.email || "",
      };
    })
    .sort((a, b) => (b.reviews_completed || 0) - (a.reviews_completed || 0))
    .slice(0, n);
}

export async function listPredictionMarketsForRequest(reviewRequestId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_prediction_markets where review_request_id = $1 order by created_at desc limit 10`,
      [reviewRequestId],
    );
    return res.rows;
  }
  return getStore().predictionMarkets.filter((m) => m.reviewRequestId === reviewRequestId);
}

export function buildPerformancePrediction(reviews) {
  const n = reviews?.length || 0;
  if (!n) return { engagementProbability: null, note: "Need reviews to estimate." };
  let sum = 0;
  let c = 0;
  for (const r of reviews) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    const t = ["hook", "pacing", "clarity", "emotion", "conversion"].reduce((s, d) => s + (Number(sc[d]) || 0), 0);
    if (t > 0) {
      sum += t / 25;
      c += 1;
    }
  }
  const base = c ? sum / c : 0.5;
  const yesK = reviews.filter((r) => String(r.keep_watching || "").toLowerCase() === "yes").length;
  const boost = (yesK / n) * 0.15;
  const engagementProbability = Math.round(Math.min(0.94, Math.max(0.08, base * 0.85 + boost + n * 0.01)) * 100);
  return {
    engagementProbability,
    note: "Heuristic only — train on outcomes when you have labeled performance data.",
  };
}
