import { after as nextAfter } from "next/server.js";
import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import {
  getVideoForUser,
  getReviewRequestById,
  getVideoById,
} from "./repositories.js";
import { syncReviewOnChainProof, attestReviewOnChain } from "../onchain/reviewAttestation.js";
import { buildFeedbackProofPayload, hashFeedbackProof } from "../rmv/proof.js";
import { PLATFORM_FEE_BPS, computeBountyFeeSplit } from "../rmv/bountyScoring.js";
import { assertSafeWebhookUrl, isSafeHttpUrl, publicReviewerHandle } from "../api/validation.js";
import { resolvePlaybackMediaUrl, resolveThumbnailMediaUrl } from "../media/storage.js";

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
      `select v.id, v.title, v.description, v.storage_key, v.blob_url, v.stream_url, v.thumbnail_url,
              v.panorama_video_id, v.created_at, v.user_id,
              coalesce(u.display_name, '') as creator_display_name
       from rmv_videos v
       left join rmv_users u on u.id = v.user_id
       where v.is_public = true and v.visibility = 'public'
       order by v.created_at desc
       limit $1`,
      [n],
    );
    return res.rows.map((v) => {
      const playbackUrl = resolvePlaybackMediaUrl(v, { isPrivate: false, ownerUserId: v.user_id });
      const thumbUrl = resolveThumbnailMediaUrl(v);
      return {
        id: v.id,
        title: v.title,
        description: v.description,
        blob_url: playbackUrl || v.stream_url || v.blob_url,
        stream_url: v.stream_url ? playbackUrl || v.stream_url : "",
        thumbnail_url: thumbUrl || v.thumbnail_url || "",
        panorama_video_id: v.panorama_video_id || "",
        created_at: v.created_at,
        creator_handle: publicReviewerHandle(v.user_id, "", v.creator_display_name),
      };
    });
  }
  const db = getStore();
  return db.videos
    .filter((v) => (v.is_public || v.isPublic) && (v.visibility || "public") === "public")
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, n)
    .map((v) => {
      const uid = v.user_id || v.userId;
      const usr = db.users.find((u) => u.id === uid);
      const playbackUrl = resolvePlaybackMediaUrl(v, { isPrivate: false, ownerUserId: uid });
      const thumbUrl = resolveThumbnailMediaUrl(v);
      return {
        id: v.id,
        title: v.title,
        description: v.description,
        blob_url: playbackUrl || v.stream_url || v.streamUrl || v.blob_url || v.blobUrl,
        stream_url: v.stream_url || v.streamUrl ? playbackUrl || v.stream_url || v.streamUrl : "",
        thumbnail_url: thumbUrl || v.thumbnail_url || v.thumbnailUrl || "",
        panorama_video_id: v.panorama_video_id || v.panoramaVideoId || "",
        created_at: v.created_at || v.createdAt,
        creator_handle: publicReviewerHandle(uid, "", usr?.display_name || usr?.displayName || ""),
      };
    });
}

export async function updateVideoMeta({
  userId,
  videoId,
  isPublic,
  visibility,
  requireAccessCode,
  parentVideoId,
}) {
  const owned = await getVideoForUser(videoId, userId);
  if (!owned) return { ok: false, error: "Video not found" };

  let nextVisibility;
  let pub;
  if (visibility === "public" || visibility === "private") {
    nextVisibility = visibility;
    pub = visibility === "public";
  } else if (isPublic !== undefined) {
    pub = Boolean(isPublic);
    nextVisibility = pub ? "public" : "private";
  } else {
    pub = Boolean(owned.is_public ?? owned.isPublic);
    nextVisibility = owned.visibility || (pub ? "public" : "private");
  }

  const nextRequireCode =
    nextVisibility === "public"
      ? false
      : requireAccessCode !== undefined
        ? Boolean(requireAccessCode)
        : Boolean(owned.require_access_code ?? owned.requireAccessCode ?? false);

  let parent = String(owned.parent_video_id ?? owned.parentVideoId ?? "");
  if (parentVideoId !== undefined) {
    const cleanParent = String(parentVideoId || "").trim().slice(0, 64);
    if (cleanParent) {
      if (cleanParent === videoId) {
        return { ok: false, error: "A video cannot be its own parent" };
      }
      const ownedParent = await getVideoForUser(cleanParent, userId);
      if (!ownedParent) {
        return { ok: false, error: "Parent video not found or not owned by you" };
      }
    }
    parent = cleanParent;
  }

  if (hasDatabase()) {
    const res = await sql(
      `update rmv_videos
       set is_public = $3, visibility = $4, require_access_code = $5, parent_video_id = $6
       where id = $1 and user_id = $2
       returning *`,
      [videoId, userId, pub, nextVisibility, nextRequireCode, parent],
    );
    if (!res.rows[0]) return { ok: false, error: "Video not found" };
    return { ok: true, video: res.rows[0] };
  }
  const v = getStore().videos.find((x) => x.id === videoId && x.userId === userId);
  if (!v) return { ok: false, error: "Video not found" };
  v.is_public = pub;
  v.isPublic = pub;
  v.visibility = nextVisibility;
  v.require_access_code = nextRequireCode;
  v.requireAccessCode = nextRequireCode;
  v.parent_video_id = parent;
  v.parentVideoId = parent;
  return { ok: true, video: v };
}

export async function upsertReviewerBio({ userId, bio, specialties }) {
  const hasBio = bio !== undefined;
  const hasSpec = specialties !== undefined;
  const b = hasBio ? String(bio || "").slice(0, 4000) : null;
  const sp = hasSpec ? String(specialties || "").slice(0, 2000) : null;

  if (hasDatabase()) {
    await sql(
      `insert into rmv_reviewer_profiles (user_id, bio, specialties, reviews_completed, credibility_score, updated_at)
       values ($1, coalesce($2, ''), coalesce($3, ''), 0, 0, now())
       on conflict (user_id) do update set
         bio = coalesce($2, rmv_reviewer_profiles.bio),
         specialties = coalesce($3, rmv_reviewer_profiles.specialties),
         updated_at = now()`,
      [userId, b, sp],
    );
    const res = await sql("select * from rmv_reviewer_profiles where user_id = $1", [userId]);
    return res.rows[0];
  }
  const db = getStore();
  let p = db.reviewerProfiles.find((x) => x.userId === userId);
  if (!p) {
    p = {
      userId,
      reviewsCompleted: 0,
      credibilityScore: 0,
      bio: b ?? "",
      specialties: sp ?? "",
    };
    db.reviewerProfiles.push(p);
  } else {
    if (hasBio) p.bio = b;
    if (hasSpec) p.specialties = sp;
  }
  return {
    user_id: userId,
    bio: p.bio,
    specialties: p.specialties,
    reviews_completed: p.reviewsCompleted ?? 0,
    credibility_score: p.credibilityScore ?? 0,
  };
}

export async function createThumbnailTitleTest({ userId, title, goals, reviewerTarget, variants }) {
  if (!variants || variants.length < 2 || variants.length > 6) {
    return { ok: false, error: "Provide 2-6 variants (thumbnail URL + headline each)." };
  }
  for (const v of variants) {
    if (!isSafeHttpUrl(v.thumbnailUrl, { requireHttps: false })) {
      return { ok: false, error: `Invalid thumbnail URL for variant "${v.label || ""}"` };
    }
  }
  const tid = createId("ttt");
  const target = Math.min(500, Math.max(1, Number(reviewerTarget) || 10));
  const cleanTitle = String(title || "Click test").slice(0, 200);
  const cleanGoals = String(goals || "").slice(0, 8000);

  if (hasDatabase()) {
    return await withTransaction(async (txSql) => {
      const tRes = await txSql(
        `insert into rmv_tt_tests (id, user_id, title, goals, reviewer_target, status)
         values ($1,$2,$3,$4,$5,'open')
         returning *`,
        [tid, userId, cleanTitle, cleanGoals, target],
      );
      const vids = [];
      for (const v of variants) {
        const vid = createId("ttv");
        await txSql(
          `insert into rmv_tt_variants (id, test_id, label, thumbnail_url, headline) values ($1,$2,$3,$4,$5)`,
          [
            vid,
            tid,
            String(v.label || "V").slice(0, 32),
            String(v.thumbnailUrl || "").trim().slice(0, 4000),
            String(v.headline || "").trim().slice(0, 500),
          ],
        );
        vids.push({ id: vid, label: v.label });
      }
      return { ok: true, test: tRes.rows[0], variantIds: vids };
    });
  }

  const db = getStore();
  const testRow = {
    id: tid,
    user_id: userId,
    userId,
    title: cleanTitle,
    goals: cleanGoals,
    reviewer_target: target,
    reviewerTarget: target,
    status: "open",
    created_at: new Date().toISOString(),
  };
  db.ttTests.push(testRow);
  const vids = [];
  for (const v of variants) {
    const vid = createId("ttv");
    db.ttVariants.push({
      id: vid,
      test_id: tid,
      testId: tid,
      label: String(v.label || "V").slice(0, 32),
      thumbnail_url: String(v.thumbnailUrl || "").trim().slice(0, 4000),
      headline: String(v.headline || "").trim().slice(0, 500),
    });
    vids.push({ id: vid, label: v.label });
  }
  return { ok: true, test: testRow, variantIds: vids };
}

export async function listMyThumbnailTests(userId, limit = 50) {
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  if (hasDatabase()) {
    const res = await sql(
      `select t.*, coalesce(rc.response_count, 0)::int as response_count
       from (
         select *
         from rmv_tt_tests
         where user_id = $1
         order by created_at desc
         limit $2
       ) t
       left join lateral (
         select count(*)::int as response_count
         from rmv_tt_responses
         where test_id = t.id
       ) rc on true
       order by t.created_at desc`,
      [userId, n],
    );
    if (!res.rows.length) return [];
    const testIds = res.rows.map((t) => t.id);
    const vRes = await sql(
      `select v.*, coalesce(vc.vote_count, 0)::int as vote_count
       from rmv_tt_variants v
       left join lateral (
         select count(*)::int as vote_count
         from rmv_tt_responses
         where picked_variant_id = v.id
       ) vc on true
       where v.test_id = any($1::text[])
       order by v.label asc`,
      [testIds],
    );
    const byTest = new Map();
    for (const v of vRes.rows) {
      if (!byTest.has(v.test_id)) byTest.set(v.test_id, []);
      byTest.get(v.test_id).push(v);
    }
    return res.rows.map((t) => ({ ...t, variants: byTest.get(t.id) || [] }));
  }
  const db = getStore();
  return db.ttTests
    .filter((t) => t.userId === userId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, n)
    .map((t) => ({
      ...t,
      variants: db.ttVariants
        .filter((v) => v.testId === t.id)
        .sort((a, b) => String(a.label || "").localeCompare(String(b.label || "")))
        .map((v) => ({
          ...v,
          vote_count: db.ttResponses.filter((r) => r.pickedVariantId === v.id).length,
        })),
      response_count: db.ttResponses.filter((r) => r.testId === t.id).length,
    }));
}

export async function listOpenThumbnailTestsForReviewer(excludeUserId, limit = 50) {
  const n = Math.min(100, Math.max(1, Number(limit) || 50));
  if (hasDatabase()) {
    const res = await sql(
      `select t.*,
              coalesce(rc.response_count, 0)::int as response_count,
              exists(
                select 1 from rmv_tt_responses myr
                where myr.test_id = t.id and myr.reviewer_user_id = $1
              ) as already_responded
       from rmv_tt_tests t
       left join lateral (
         select count(*)::int as response_count
         from rmv_tt_responses
         where test_id = t.id
       ) rc on true
       where t.status = 'open'
         and t.user_id <> $1
         and coalesce(rc.response_count, 0) < t.reviewer_target
       order by t.created_at desc
       limit $2`,
      [excludeUserId, n],
    );
    if (!res.rows.length) return [];
    const testIds = res.rows.map((t) => t.id);
    const vRes = await sql(
      `select * from rmv_tt_variants where test_id = any($1::text[]) order by label asc`,
      [testIds],
    );
    const byTest = new Map();
    for (const v of vRes.rows) {
      if (!byTest.has(v.test_id)) byTest.set(v.test_id, []);
      byTest.get(v.test_id).push(v);
    }
    return res.rows.map((t) => ({ ...t, variants: byTest.get(t.id) || [] }));
  }
  const db = getStore();
  return db.ttTests
    .filter((t) => t.status === "open" && t.userId !== excludeUserId)
    .map((t) => {
      const c = db.ttResponses.filter((r) => r.testId === t.id).length;
      const alreadyResponded = db.ttResponses.some(
        (r) => r.testId === t.id && r.reviewerUserId === excludeUserId,
      );
      return {
        ...t,
        variants: db.ttVariants
          .filter((v) => v.testId === t.id)
          .sort((a, b) => String(a.label || "").localeCompare(String(b.label || ""))),
        response_count: c,
        already_responded: alreadyResponded,
      };
    })
    .filter((t) => t.response_count < (t.reviewer_target || t.reviewerTarget || 10))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, n);
}

export async function submitThumbnailTestResponse({ testId, reviewerUserId, pickedVariantId, body }) {
  const text = String(body || "").trim();
  if (text.length < 5) return { ok: false, error: "Response too short" };
  if (hasDatabase()) {
    try {
      return await withTransaction(async (txSql) => {
        const tRes = await txSql("select * from rmv_tt_tests where id = $1 limit 1 for update", [
          testId,
        ]);
        const test = tRes.rows[0];
        if (!test || test.status !== "open") return { ok: false, error: "Test not found or closed" };
        if (test.user_id === reviewerUserId) {
          return { ok: false, error: "You cannot respond to your own test" };
        }
        const vRes = await txSql(
          "select id from rmv_tt_variants where id = $1 and test_id = $2 limit 1",
          [pickedVariantId, testId],
        );
        if (!vRes.rows[0]) return { ok: false, error: "Invalid variant" };

        const countRes = await txSql(
          "select count(*)::int as c from rmv_tt_responses where test_id = $1",
          [testId],
        );
        const current = countRes.rows[0]?.c ?? 0;
        const target = test.reviewer_target || 10;
        if (current >= target) {
          await txSql("update rmv_tt_tests set status = 'complete' where id = $1", [testId]);
          return { ok: false, error: "Test response target reached" };
        }

        const rid = createId("ttr");
        await txSql(
          `insert into rmv_tt_responses (id, test_id, reviewer_user_id, picked_variant_id, body) values ($1,$2,$3,$4,$5)`,
          [rid, testId, reviewerUserId, pickedVariantId, text],
        );
        const nextCount = current + 1;
        if (nextCount >= target) {
          await txSql("update rmv_tt_tests set status = 'complete' where id = $1", [testId]);
        }
        return { ok: true, responseCount: nextCount };
      });
    } catch (e) {
      if (String(e?.code) === "23505") return { ok: false, error: "Already responded" };
      throw e;
    }
  }
  const db = getStore();
  const test = db.ttTests.find((x) => x.id === testId);
  if (!test || test.status !== "open") return { ok: false, error: "Test not found or closed" };
  if (test.userId === reviewerUserId) {
    return { ok: false, error: "You cannot respond to your own test" };
  }
  const variant = db.ttVariants.find((x) => x.id === pickedVariantId && x.testId === testId);
  if (!variant) return { ok: false, error: "Invalid variant" };
  if (db.ttResponses.some((x) => x.testId === testId && x.reviewerUserId === reviewerUserId)) {
    return { ok: false, error: "Already responded" };
  }
  const target = test.reviewerTarget || test.reviewer_target || 10;
  const current = db.ttResponses.filter((x) => x.testId === testId).length;
  if (current >= target) {
    test.status = "complete";
    return { ok: false, error: "Test response target reached" };
  }
  const rid = createId("ttr");
  db.ttResponses.push({
    id: rid,
    testId,
    reviewerUserId,
    pickedVariantId,
    body: text,
  });
  const nextCount = current + 1;
  if (nextCount >= target) test.status = "complete";
  return { ok: true, responseCount: nextCount };
}

export async function createBounty({
  creatorUserId,
  reviewRequestId,
  amountCents,
  minTopPercentile,
  asset = "USDC",
  chainFamily = "solana",
  network = "devnet",
  chainId = null,
  tokenAddress = "",
  termsNote = "",
  splitMode = "equal",
}) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req || (req.user_id || req.userId) !== creatorUserId) {
    return { ok: false, error: "Not your request" };
  }
  const cents = Math.min(1_000_000_000, Math.floor(Number(amountCents) || 0));
  if (cents < 100) {
    return { ok: false, error: "Minimum bounty is $1.00 (100 cents)" };
  }
  const pct = Math.min(100, Math.max(1, Number(minTopPercentile) || 10));
  const cleanAsset = String(asset || "USDC").toUpperCase() === "SOL" ? "SOL" : "USDC";
  const cleanFamily = String(chainFamily || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const cleanNetwork =
    cleanFamily === "solana"
      ? network === "mainnet-beta"
        ? "mainnet-beta"
        : "devnet"
      : "";
  const cleanChainId = cleanFamily === "evm" ? Number(chainId || 84532) : null;
  const cleanToken = String(tokenAddress || "").trim().slice(0, 128);
  const cleanTerms = String(termsNote || "").trim().slice(0, 400);
  const cleanSplitMode = String(splitMode || "").toLowerCase() === "weighted" ? "weighted" : "equal";
  const feeSplit = computeBountyFeeSplit(cents, PLATFORM_FEE_BPS);
  const id = createId("bty");

  if (hasDatabase()) {
    const existing = await sql(
      `select id, status from rmv_bounties
       where review_request_id = $1
         and status in ('listed','funded','settling','settlement_partial','settled')
       limit 1`,
      [reviewRequestId],
    );
    if (existing.rows.length > 0) {
      return { ok: false, error: "This request already has an active or settled bounty" };
    }
    try {
      await sql(
        `insert into rmv_bounties
           (id, review_request_id, creator_user_id, amount_cents, min_top_percentile, status, asset, chain_family, network, chain_id, token_address, terms_note, platform_fee_bps, split_mode)
         values ($1,$2,$3,$4,$5,'listed',$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          reviewRequestId,
          creatorUserId,
          cents,
          pct,
          cleanAsset,
          cleanFamily,
          cleanNetwork,
          cleanChainId,
          cleanToken,
          cleanTerms,
          feeSplit.feeBps,
          cleanSplitMode,
        ],
      );
    } catch (err) {
      if (String(err?.code) === "23505") {
        return { ok: false, error: "This request already has an active bounty" };
      }
      throw err;
    }
    return {
      ok: true,
      bountyId: id,
      amountCents: cents,
      minTopPercentile: pct,
      asset: cleanAsset,
      chainFamily: cleanFamily,
      network: cleanNetwork,
      chainId: cleanChainId,
      tokenAddress: cleanToken,
      termsNote: cleanTerms,
      splitMode: cleanSplitMode,
      platformFeeBps: feeSplit.feeBps,
      platformFeeCents: feeSplit.feeCents,
      netPoolCents: feeSplit.netPoolCents,
    };
  }
  const db = getStore();
  if (
    db.bounties.some(
      (b) =>
        b.review_request_id === reviewRequestId &&
        ["listed", "funded", "settling", "settlement_partial", "settled"].includes(b.status),
    )
  ) {
    return { ok: false, error: "This request already has an active or settled bounty" };
  }
  db.bounties.push({
    id,
    review_request_id: reviewRequestId,
    creator_user_id: creatorUserId,
    creatorUserId,
    amount_cents: cents,
    min_top_percentile: pct,
    status: "listed",
    asset: cleanAsset,
    chain_family: cleanFamily,
    network: cleanNetwork,
    chain_id: cleanChainId,
    token_address: cleanToken,
    terms_note: cleanTerms,
    split_mode: cleanSplitMode,
    platform_fee_bps: feeSplit.feeBps,
    created_at: new Date().toISOString(),
  });
  return {
    ok: true,
    bountyId: id,
    amountCents: cents,
    minTopPercentile: pct,
    asset: cleanAsset,
    chainFamily: cleanFamily,
    network: cleanNetwork,
    chainId: cleanChainId,
    tokenAddress: cleanToken,
    termsNote: cleanTerms,
    splitMode: cleanSplitMode,
    platformFeeBps: feeSplit.feeBps,
    platformFeeCents: feeSplit.feeCents,
    netPoolCents: feeSplit.netPoolCents,
  };
}

export async function placeAuctionBid({ reviewRequestId, bidderUserId, bidCents, note }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req || req.status !== "open") return { ok: false, error: "Request not found or closed" };
  const vid = await getVideoById(req.video_id || req.videoId);
  const owner = vid?.user_id || vid?.userId;
  if (owner === bidderUserId) return { ok: false, error: "Owner cannot bid" };
  const cents = Math.min(1_000_000_000, Math.floor(Number(bidCents) || 0));
  if (cents < 100) return { ok: false, error: "Minimum bid is $1.00 (100 cents)" };
  const id = createId("auc");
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

export async function listAuctionBids(reviewRequestId, limit = 100) {
  const n = Math.min(200, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_auction_bids where review_request_id = $1 order by bid_cents desc, created_at desc limit $2`,
      [reviewRequestId, n],
    );
    return res.rows;
  }
  return getStore()
    .auctionBids.filter((x) => x.reviewRequestId === reviewRequestId)
    .sort((a, b) => (b.bid_cents || 0) - (a.bid_cents || 0))
    .slice(0, n);
}

export async function upsertSubscriptionPlan({ creatorUserId, name, monthlyCents, reviewsQuota }) {
  const cleanName = String(name || "").trim().slice(0, 120);
  if (!cleanName) return { ok: false, error: "Plan name is required" };
  const id = createId("sub");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_subscription_plans (id, creator_user_id, name, monthly_cents, reviews_quota, active) values ($1,$2,$3,$4,$5,true)`,
      [
        id,
        creatorUserId,
        cleanName,
        Math.max(0, Number(monthlyCents) || 0),
        Math.min(500, Math.max(1, Number(reviewsQuota) || 10)),
      ],
    );
    return { ok: true, planId: id };
  }
  getStore().subscriptionPlans.push({
    id,
    creatorUserId,
    name: cleanName,
    monthly_cents: Math.max(0, Number(monthlyCents) || 0),
    reviews_quota: Math.min(500, Math.max(1, Number(reviewsQuota) || 10)),
    active: true,
  });
  return { ok: true, planId: id };
}

export async function listMySubscriptionPlans(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_subscription_plans where creator_user_id = $1 order by created_at desc limit 50`,
      [userId],
    );
    return res.rows;
  }
  return getStore().subscriptionPlans.filter((p) => p.creatorUserId === userId);
}

export async function createStakeRecord({ userId, contextType, contextId, amountLabel }) {
  const id = createId("stk");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_stakes (id, user_id, context_type, context_id, amount_label, status) values ($1,$2,$3,$4,$5,'recorded')`,
      [
        id,
        userId,
        String(contextType).slice(0, 32),
        String(contextId).slice(0, 128),
        String(amountLabel).slice(0, 120),
      ],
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
    const res = await sql(
      `select * from rmv_stakes where user_id = $1 order by created_at desc limit 100`,
      [userId],
    );
    return res.rows;
  }
  return getStore().stakes.filter((s) => s.userId === userId);
}

export async function createFeedbackNftStub({ reviewId, requesterUserId, reviewerWallet = "" }) {
  if (hasDatabase()) {
    const r = await sql("select * from rmv_reviews where id = $1 limit 1", [reviewId]);
    const row = r.rows[0];
    if (!row || row.reviewer_user_id !== requesterUserId) {
      return { ok: false, error: "Only the reviewer who wrote the review can create a record for it." };
    }
    const existingNft = await sql(
      "select id from rmv_feedback_nfts where review_id = $1 limit 1",
      [reviewId],
    );
    if (existingNft.rows.length > 0) {
      return { ok: false, error: "Record already exists for this review" };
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
      if (String(e?.code) === "23505") return { ok: false, error: "Record already exists for this review" };
      throw e;
    }
    return {
      ok: true,
      nftId: id,
      mintStatus,
      mintTx,
      protocol: synced.ok ? synced : null,
    };
  }
  const db = getStore();
  const row = db.reviews.find((x) => x.id === reviewId);
  if (!row || row.reviewerUserId !== requesterUserId) {
    return { ok: false, error: "Only the reviewer who wrote the review can create a record for it." };
  }
  if (db.feedbackNfts.some((x) => x.reviewId === reviewId)) {
    return { ok: false, error: "Record already exists for this review" };
  }
  const id = createId("nft");
  db.feedbackNfts.push({ id, reviewId, mint_status: "off_chain_stub" });
  return { ok: true, nftId: id };
}

export async function createPredictionMarket({ ownerUserId, reviewRequestId, question }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req || (req.user_id || req.userId) !== ownerUserId) {
    return { ok: false, error: "Not your request" };
  }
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
    return await withTransaction(async (txSql) => {
      const mRes = await txSql(
        "select * from rmv_prediction_markets where id = $1 limit 1 for update",
        [marketId],
      );
      if (!mRes.rows[0]) return { ok: false, error: "Market not found" };
      await txSql(
        `insert into rmv_prediction_trades (id, market_id, user_id, side, units) values ($1,$2,$3,$4,$5)`,
        [id, marketId, userId, s, u],
      );
      const col = s === "yes" ? "yes_pool" : "no_pool";
      const updated = await txSql(
        `update rmv_prediction_markets set ${col} = ${col} + $2 where id = $1 returning *`,
        [marketId, u],
      );
      return { ok: true, market: updated.rows[0], note: "Toy points pool — not real money." };
    });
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
    const t = await sql(
      "select * from rmv_prediction_trades where market_id = $1 order by created_at desc limit 50",
      [marketId],
    );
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
  const ex = db.feedbackProofs.find((x) => x.reviewId === reviewId || x.review_id === reviewId);
  const row = {
    reviewId,
    review_id: reviewId,
    contentHash,
    content_hash: contentHash,
    attestation: attestation || {},
  };
  if (ex) Object.assign(ex, row);
  else db.feedbackProofs.push(row);
  return { ok: true };
}

export async function createLiveSession({ hostUserId, reviewRequestId }) {
  const req = await getReviewRequestById(reviewRequestId);
  if (!req) return { ok: false, error: "Request not found" };
  const owner = req.user_id || req.userId;
  if (owner !== hostUserId) {
    return { ok: false, error: "Only the creator can open a live session for this request" };
  }
  const existing = await findLiveSessionForRequest(reviewRequestId);
  if (existing) {
    return { ok: true, sessionId: existing.id, reused: true };
  }
  const id = createId("liv");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_live_sessions (id, review_request_id, host_user_id, status) values ($1,$2,$3,'open')`,
      [id, reviewRequestId, hostUserId],
    );
    return { ok: true, sessionId: id };
  }
  getStore().liveSessions.push({
    id,
    reviewRequestId,
    review_request_id: reviewRequestId,
    hostUserId,
    host_user_id: hostUserId,
    status: "open",
    created_at: new Date().toISOString(),
  });
  return { ok: true, sessionId: id };
}

export async function getLiveSessionById(sessionId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_live_sessions where id = $1 limit 1", [sessionId]);
    return res.rows[0] || null;
  }
  return getStore().liveSessions.find((s) => s.id === sessionId) || null;
}

export async function canAccessLiveSession(sessionId, userId) {
  const live = await getLiveSessionById(sessionId);
  if (!live || live.status !== "open") return { ok: false, status: 404, error: "Live session not found" };
  const reqId = live.review_request_id || live.reviewRequestId;
  const req = await getReviewRequestById(reqId);
  if (!req) return { ok: false, status: 404, error: "Review request not found" };
  const owner = req.user_id || req.userId;
  if (owner !== userId && req.status !== "open") {
    return { ok: false, status: 403, error: "Forbidden" };
  }
  return { ok: true, live };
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
  const access = await canAccessLiveSession(sessionId, userId);
  if (!access.ok) return { ok: false, error: access.error, status: access.status };
  const text = String(body || "").trim().slice(0, 4000);
  if (text.length < 1) return { ok: false, error: "Empty message", status: 400 };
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
  getStore().liveMessages.push({
    id,
    sessionId,
    userId,
    body: text,
    created_at: new Date().toISOString(),
  });
  return { ok: true, messageId: id };
}

export async function listLiveMessages(sessionId, limit = 100) {
  const n = Math.min(500, Math.max(1, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_live_messages where session_id = $1 order by created_at desc limit $2`,
      [sessionId, n],
    );
    return res.rows.reverse();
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
    const peerRes = await sql("select id from rmv_users where id = $1 limit 1", [other]);
    if (!peerRes.rows[0]) return { ok: false, error: "Recipient user not found" };
    const findExisting = () =>
      sql(
        `select * from rmv_chat_threads where
          ((user_a = $1 and user_b = $2) or (user_a = $2 and user_b = $1))
          and coalesce(review_request_id,'') = $3
          order by created_at asc
          limit 1`,
        [userId, other, rid],
      );
    const res = await findExisting();
    if (res.rows[0]) return { ok: true, thread: res.rows[0] };
    const id = createId("cht");
    try {
      const ins = await sql(
        `insert into rmv_chat_threads (id, user_a, user_b, review_request_id) values ($1,$2,$3,$4) returning *`,
        [id, userId, other, rid],
      );
      return { ok: true, thread: ins.rows[0] };
    } catch (e) {
      if (String(e?.code) === "23505") {
        const raced = await findExisting();
        if (raced.rows[0]) return { ok: true, thread: raced.rows[0] };
      }
      throw e;
    }
  }
  const db = getStore();
  if (!db.users.some((u) => u.id === other)) {
    return { ok: false, error: "Recipient user not found" };
  }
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

export async function isChatThreadMember(threadId, userId) {
  if (hasDatabase()) {
    const th = await sql("select user_a, user_b from rmv_chat_threads where id = $1 limit 1", [
      threadId,
    ]);
    const t = th.rows[0];
    return Boolean(t && (t.user_a === userId || t.user_b === userId));
  }
  const t = getStore().chatThreads.find((x) => x.id === threadId);
  return Boolean(t && (t.userA === userId || t.userB === userId));
}

export async function appendChatMessage({ threadId, fromUserId, body }) {
  const allowed = await isChatThreadMember(threadId, fromUserId);
  if (!allowed) return { ok: false, error: "Thread not found", status: 404 };
  const text = String(body || "").trim().slice(0, 8000);
  if (text.length < 1) return { ok: false, error: "Empty", status: 400 };
  const id = createId("chm");
  if (hasDatabase()) {
    await sql(
      `insert into rmv_chat_messages (id, thread_id, from_user_id, body) values ($1,$2,$3,$4)`,
      [id, threadId, fromUserId, text],
    );
    return { ok: true, messageId: id };
  }
  getStore().chatMessages.push({
    id,
    threadId,
    fromUserId,
    body: text,
    created_at: new Date().toISOString(),
  });
  return { ok: true, messageId: id };
}

export async function listChatMessages(threadId, userId) {
  const allowed = await isChatThreadMember(threadId, userId);
  if (!allowed) return null;
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_chat_messages where thread_id = $1 order by created_at desc limit 500`,
      [threadId],
    );
    return res.rows.reverse();
  }
  return getStore()
    .chatMessages.filter((m) => m.threadId === threadId)
    .slice(-500);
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
  const rid = String(reviewRequestId || "").trim().slice(0, 64);
  if (rid) {
    const req = await getReviewRequestById(rid);
    if (!req || (req.user_id || req.userId) !== creatorUserId) {
      return { ok: false, error: "Review request not found or not owned by you" };
    }
  }
  const id = createId("grp");
  const mids = JSON.stringify([creatorUserId]);
  if (hasDatabase()) {
    try {
      await sql(
        `insert into rmv_group_rooms (id, slug, title, review_request_id, created_by, member_ids) values ($1,$2,$3,$4,$5,$6::jsonb)`,
        [id, s, String(title || "Room").slice(0, 200), rid, creatorUserId, mids],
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
    reviewRequestId: rid,
    createdBy: creatorUserId,
    member_ids: [creatorUserId],
  });
  return { ok: true, roomId: id, slug: s };
}

export async function joinGroupRoom({ slug, userId }) {
  if (hasDatabase()) {
    return await withTransaction(async (txSql) => {
      const res = await txSql("select * from rmv_group_rooms where slug = $1 limit 1 for update", [
        slug,
      ]);
      const room = res.rows[0];
      if (!room) return { ok: false, error: "Room not found" };
      const ids = memberIdsParse(room.member_ids);
      if (!ids.includes(userId)) {
        ids.push(userId);
        await txSql(`update rmv_group_rooms set member_ids = $2::jsonb where id = $1`, [
          room.id,
          JSON.stringify(ids),
        ]);
      }
      return { ok: true, roomId: room.id, memberCount: ids.length };
    });
  }
  const room = getStore().groupRooms.find((r) => r.slug === slug);
  if (!room) return { ok: false, error: "Room not found" };
  const ids = Array.isArray(room.member_ids) ? [...room.member_ids] : [];
  if (!ids.includes(userId)) ids.push(userId);
  room.member_ids = ids;
  return { ok: true, roomId: room.id, memberCount: ids.length };
}

export async function registerAgentWebhook({ userId, url, events }) {
  const checked = await assertSafeWebhookUrl(url);
  if (!checked.ok) return { ok: false, error: checked.error };

  const existing = await listAgentWebhooks(userId);
  if (existing.length >= 10) {
    return { ok: false, error: "Maximum 10 webhooks per account" };
  }

  const id = createId("agt");
  if (hasDatabase()) {
    await sql(`insert into rmv_agent_webhooks (id, user_id, url, events) values ($1,$2,$3,$4)`, [
      id,
      userId,
      checked.url.slice(0, 2000),
      String(events || "review.completed").slice(0, 500),
    ]);
    return { ok: true, webhookId: id };
  }
  getStore().agentWebhooks.push({
    id,
    userId,
    url: checked.url.slice(0, 2000),
    events: String(events || "review.completed").slice(0, 500),
  });
  return { ok: true, webhookId: id };
}

export async function listAgentWebhooks(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select * from rmv_agent_webhooks where user_id = $1 order by created_at desc limit 20`,
      [userId],
    );
    return res.rows;
  }
  return getStore().agentWebhooks.filter((w) => w.userId === userId);
}

/** Background HTTP hooks for autonomous agents via Next.js after() (SSRF-guarded, timed out, event-filtered). */
export async function dispatchReviewCompletedForRequest(reviewRequestId, payload) {
  runInBackground(async () => {
    const req = await getReviewRequestById(reviewRequestId);
    if (!req) return;
    const uid = req.user_id || req.userId;
    const hooks = hasDatabase()
      ? (await sql(`select url, events from rmv_agent_webhooks where user_id = $1 limit 10`, [uid])).rows
      : getStore().agentWebhooks.filter((h) => h.userId === uid).slice(0, 10);
    if (!hooks.length) return;
    const body = JSON.stringify({ event: "review.completed", reviewRequestId, ...payload });
    await Promise.allSettled(
      hooks.map(async (h) => {
        const subscribed = String(h.events || "review.completed")
          .split(",")
          .map((e) => e.trim());
        if (!subscribed.includes("review.completed") && !subscribed.includes("*")) return;
        const checked = await assertSafeWebhookUrl(h.url);
        if (!checked.ok) return;
        await fetch(checked.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(5000),
          body,
        });
      }),
    );
  });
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
      `select i.*, v.title as video_title from rmv_video_iterations i join rmv_videos v on v.id = i.video_id where i.owner_user_id = $1 order by i.created_at desc limit 100`,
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
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 100);
}

/** Public reviewer leaderboard — NEVER exposes personal emails or raw user IDs. */
export async function listReviewerLeaderboard(limit = 30) {
  const n = Math.min(100, Math.max(1, Number(limit) || 30));
  if (hasDatabase()) {
    const res = await sql(
      `select p.user_id, p.reviews_completed, p.credibility_score, p.bio, p.specialties, p.verified_expert,
              coalesce(u.display_name, '') as display_name
       from rmv_reviewer_profiles p
       left join rmv_users u on u.id = p.user_id
       where p.reviews_completed > 0 or p.bio <> '' or p.specialties <> ''
       order by p.reviews_completed desc, p.credibility_score desc nulls last
       limit $1`,
      [n],
    );
    return res.rows.map((p) => ({
      handle: publicReviewerHandle(p.user_id, "", p.display_name),
      reviews_completed: p.reviews_completed,
      credibility_score: p.credibility_score,
      bio: p.bio || "",
      specialties: p.specialties || "",
      verified_expert: Boolean(p.verified_expert),
    }));
  }
  const db = getStore();
  return [...db.reviewerProfiles]
    .filter((p) => (p.reviewsCompleted || 0) > 0 || p.bio || p.specialties)
    .map((p) => {
      const usr = db.users.find((u) => u.id === p.userId);
      return {
        handle: publicReviewerHandle(p.userId, "", usr?.display_name || usr?.displayName || ""),
        reviews_completed: p.reviewsCompleted,
        credibility_score: p.credibilityScore,
        bio: p.bio || "",
        specialties: p.specialties || "",
        verified_expert: Boolean(p.verifiedExpert),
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
    const t = ["hook", "pacing", "clarity", "emotion", "conversion"].reduce(
      (s, d) => s + (Number(sc[d]) || 0),
      0,
    );
    if (t > 0) {
      sum += t / 25;
      c += 1;
    }
  }
  if (c === 0) return { engagementProbability: null, note: "Need scored reviews to estimate." };
  const base = sum / c;
  const yesK = reviews.filter((r) => String(r.keep_watching || "").toLowerCase() === "yes").length;
  const boost = (yesK / n) * 0.15;
  const engagementProbability = Math.round(
    Math.min(0.94, Math.max(0.08, base * 0.85 + boost + Math.min(0.05, n * 0.005))) * 100,
  );
  return {
    engagementProbability,
    note: "Heuristic estimate from reviewer scores and keep-watching intent.",
  };
}
