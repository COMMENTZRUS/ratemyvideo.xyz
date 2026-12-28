import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  deleteMediaObject,
  resolvePlaybackMediaUrl,
  signBunnyPlaybackUrl,
  signPrivateMediaToken,
  signR2PresignedUrl,
  verifyPrivateMediaToken,
} from "../lib/media/storage.js";
import { resolvePgPoolMax } from "../lib/db/client.js";
import { schemaSql } from "../lib/db/schema.js";
import {
  HANDLE_SYNC_NEGATIVE_TTL_MS,
  isHandleSyncRecentlyChecked,
  markHandleSyncChecked,
  resetHandleSyncCacheForTests,
} from "../lib/commentProtocol/handleSync.js";
import { getEvmRpcUrl } from "../lib/revenue/splitter.js";
import { createId, getStore } from "../lib/db/memoryStore.js";
import { createVideo, deleteVideoForUser, ensureUser } from "../lib/db/repositories.js";
import {
  STALE_SETTLING_TIMEOUT_MS,
  isStaleSettlingBounty,
  recoverStaleSettlingBounties,
  settleBounty,
} from "../lib/db/settlementRepositories.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(__dirname, "..");

function walkRouteFiles(dir) {
  let out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walkRouteFiles(full));
    else if (entry.name === "route.js") out.push(full);
  }
  return out;
}

describe("Scaling Audit Pillar 1: Media offload, multipart uploads, deletion & playback", () => {
  it("generates AWS SigV4 presigned URLs for Cloudflare R2 and Bunny CDN signed playback URLs", () => {
    const url = signR2PresignedUrl({
      method: "PUT",
      storageKey: "rmv/usr_1/clip.mp4",
      expiresInSeconds: 900,
      config: {
        accountId: "acct123",
        accessKeyId: "AKIA_TEST",
        secretAccessKey: "SECRET_TEST",
        bucket: "rmv-media",
        publicBaseUrl: "https://media.ratemyvideo.xyz",
        endpointHost: "acct123.r2.cloudflarestorage.com",
      },
      now: new Date("2026-12-28T12:00:00Z"),
    });
    assert.ok(url.startsWith("https://acct123.r2.cloudflarestorage.com/rmv-media/rmv/usr_1/clip.mp4?"));
    assert.ok(url.includes("X-Amz-Algorithm=AWS4-HMAC-SHA256"));
    assert.ok(url.includes("X-Amz-Expires=900"));
    assert.ok(url.includes("X-Amz-Signature="));

    const bunnyUrl = signBunnyPlaybackUrl({
      path: "/guid-123/playlist.m3u8",
      expiresInSeconds: 1800,
      config: {
        libraryId: "99",
        apiKey: "key",
        cdnHostname: "vz-test.b-cdn.net",
        tokenAuthKey: "token-secret",
      },
      nowSec: 1798459200,
    });
    assert.ok(bunnyUrl.startsWith("https://vz-test.b-cdn.net/guid-123/playlist.m3u8?token="));
    assert.ok(bunnyUrl.includes("expires=1798461000"));
  });

  it("enforces signed URLs for private uploads and verifies private media tokens", () => {
    const token = signPrivateMediaToken({ videoId: "vid_priv_1", expiresInSeconds: 600, nowSec: 1000 });
    assert.equal(verifyPrivateMediaToken(token, "vid_priv_1", 1200), true);
    assert.equal(verifyPrivateMediaToken(token, "vid_other", 1200), false);
    assert.equal(verifyPrivateMediaToken(token, "vid_priv_1", 1700), false);

    const signedPrivate = resolvePlaybackMediaUrl(
      { id: "vid_priv_1", blob_url: "https://abc.public.blob.vercel-storage.com/rmv/u/a.mp4", storage_key: "rmv/u/a.mp4" },
      { isPrivate: true },
    );
    assert.ok(signedPrivate.startsWith("/api/videos/vid_priv_1/media?token="));

    const publicUrl = resolvePlaybackMediaUrl(
      { id: "vid_pub_1", blob_url: "https://abc.public.blob.vercel-storage.com/rmv/u/a.mp4", storage_key: "rmv/u/a.mp4" },
      { isPrivate: false },
    );
    assert.equal(publicUrl, "https://abc.public.blob.vercel-storage.com/rmv/u/a.mp4");
  });

  it("deletes backing media objects on deleteVideoForUser and calls Vercel Blob del()", async () => {
    const { user } = await ensureUser({ privyUserId: `did:privy:scale_del_${Date.now()}` });
    const vid = await createVideo({
      userId: user.id,
      storageKey: `rmv/${user.id}/cut.mp4`,
      blobUrl: "https://abc.public.blob.vercel-storage.com/rmv/u/cut.mp4",
      title: "Cleanup check",
      visibility: "private",
    });

    const deletedArgs = [];
    const res = await deleteVideoForUser(vid.id, user.id, {
      deleteMedia: async (info) => {
        deletedArgs.push(info);
        return { ok: true };
      },
    });
    assert.equal(res.ok, true);
    assert.equal(deletedArgs.length, 1);
    assert.equal(deletedArgs[0].blobUrl, "https://abc.public.blob.vercel-storage.com/rmv/u/cut.mp4");

    const prevToken = process.env.BLOB_READ_WRITE_TOKEN;
    try {
      process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_test";
      const blobCalls = [];
      const delRes = await deleteMediaObject(
        {
          storageKey: "rmv/u/cut.mp4",
          blobUrl: "https://abc.public.blob.vercel-storage.com/rmv/u/cut.mp4",
        },
        {
          blobDel: async (urls) => {
            blobCalls.push(urls);
          },
        },
      );
      assert.equal(delRes.ok, true);
      assert.deepEqual(blobCalls, [["https://abc.public.blob.vercel-storage.com/rmv/u/cut.mp4"]]);
    } finally {
      if (prevToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
      else process.env.BLOB_READ_WRITE_TOKEN = prevToken;
    }
  });

  it("enables multipart: true, removes <video> browse cards, and removes autoPlay with preload=metadata", () => {
    const uploadClientSrc = fs.readFileSync(path.join(repoRoot, "lib/media/uploadClient.js"), "utf8");
    assert.ok(uploadClientSrc.includes("multipart: true"));

    const watchSrc = fs.readFileSync(path.join(repoRoot, "components/studio/StudioWatchView.jsx"), "utf8");
    assert.ok(!watchSrc.includes("<video"));

    const playerSrc = fs.readFileSync(path.join(repoRoot, "components/PanoramaCreatorVideo.jsx"), "utf8");
    assert.ok(!playerSrc.includes("autoPlay"));
    assert.ok(playerSrc.includes('preload="metadata"'));
    assert.ok(playerSrc.includes("if (!panoramaVideoId)"));
  });
});

describe("Scaling Audit Pillar 2: Zero cold-start DDL, PG pool cap & required indexes", () => {
  it("contains zero cold-start DDL or pg_advisory_lock in lib/db/client.js and defaults PG_POOL_MAX to 2", () => {
    const clientSrc = fs.readFileSync(path.join(repoRoot, "lib/db/client.js"), "utf8");
    assert.ok(!clientSrc.includes("ensureSchema"));
    assert.ok(!clientSrc.includes("pg_advisory_lock"));
    assert.ok(!clientSrc.includes("schemaSql"));
    assert.ok(clientSrc.includes("globalThis"));

    const prev = process.env.PG_POOL_MAX;
    try {
      delete process.env.PG_POOL_MAX;
      assert.equal(resolvePgPoolMax(), 2);
      process.env.PG_POOL_MAX = "5";
      assert.equal(resolvePgPoolMax(), 5);
    } finally {
      if (prev === undefined) delete process.env.PG_POOL_MAX;
      else process.env.PG_POOL_MAX = prev;
    }
  });

  it("defines all scaling indexes in schemaSql and uses index-friendly non-coalesce predicates", () => {
    for (const expectedIdx of [
      "rmv_reviews_created_at_desc_idx",
      "rmv_review_requests_status_created_idx",
      "rmv_bounties_req_created_desc_idx",
      "rmv_reviewer_profiles_rank_idx",
      "rmv_users_wallet_idx",
      "rmv_payout_accounts_handle_idx",
      "rmv_payout_destinations_address_idx",
      "rmv_spent_tx_refs_lower_idx",
      "rmv_escrow_intents_lower_tx_ref_idx",
      "handle_sync_checked_at",
      "settling_started_at",
    ]) {
      assert.ok(schemaSql.includes(expectedIdx), `Missing schema definition: ${expectedIdx}`);
    }

    const platSrc = fs.readFileSync(path.join(repoRoot, "lib/db/platformRepositories.js"), "utf8");
    assert.ok(!platSrc.includes("coalesce(v.visibility"));
    const repoSrc = fs.readFileSync(path.join(repoRoot, "lib/db/repositories.js"), "utf8");
    assert.ok(!repoSrc.includes("coalesce(v.visibility"));
    assert.ok(repoSrc.includes("limit 5000"));
  });
});

describe("Scaling Audit Pillar 3: Handle-sync negative cache & zero client double-fetches", () => {
  it("negative-caches handle sync checks for 24h and keeps listReviewsForRequest non-blocking", () => {
    resetHandleSyncCacheForTests();
    const now = 1_800_000_000_000;
    assert.equal(isHandleSyncRecentlyChecked("usr_cache_1", null, now), false);
    markHandleSyncChecked("usr_cache_1", now);
    assert.equal(isHandleSyncRecentlyChecked("usr_cache_1", null, now + 60_000), true);
    assert.equal(
      isHandleSyncRecentlyChecked("usr_cache_1", null, now + HANDLE_SYNC_NEGATIVE_TTL_MS + 1000),
      false,
    );

    const recentIso = new Date(now - 3600_000).toISOString();
    const staleIso = new Date(now - HANDLE_SYNC_NEGATIVE_TTL_MS - 3600_000).toISOString();
    assert.equal(isHandleSyncRecentlyChecked("usr_db_1", recentIso, now), true);
    assert.equal(isHandleSyncRecentlyChecked("usr_db_1", staleIso, now), false);

    const poolSrc = fs.readFileSync(path.join(repoRoot, "components/VideoCommentPool.jsx"), "utf8");
    assert.ok(poolSrc.includes("hydratedRequestIdRef"));

    const studioHookSrc = fs.readFileSync(
      path.join(repoRoot, "components/studio/useStudioAuthAndVideos.js"),
      "utf8",
    );
    assert.ok(studioHookSrc.includes("useSession()"));
    assert.ok(!studioHookSrc.includes('fetch("/api/session"'));

    const dashSrc = fs.readFileSync(path.join(repoRoot, "components/DashboardClient.jsx"), "utf8");
    assert.ok(dashSrc.includes("useSession()"));
    assert.ok(!dashSrc.includes('fetch("/api/session"'));
    assert.ok(dashSrc.includes("ensureTabLoaded"));
  });
});

describe("Scaling Audit Pillar 4: Settlement timeouts, stale-settling recovery & EVM RPC envs", () => {
  it("detects and recovers stale >5m settling bounties without locking or double-paying", async () => {
    const now = Date.now();
    assert.equal(
      isStaleSettlingBounty({ status: "settling", settling_started_at: new Date(now - 60_000).toISOString() }, now),
      false,
    );
    assert.equal(
      isStaleSettlingBounty(
        { status: "settling", settling_started_at: new Date(now - STALE_SETTLING_TIMEOUT_MS - 5_000).toISOString() },
        now,
      ),
      true,
    );

    const { user: creator } = await ensureUser({ privyUserId: `did:privy:stale_c_${Date.now()}` });
    const { user: rev1 } = await ensureUser({ privyUserId: `did:privy:stale_r1_${Date.now()}` });
    const { user: rev2 } = await ensureUser({ privyUserId: `did:privy:stale_r2_${Date.now()}` });

    const db = getStore();
    const vidId = createId("vid");
    const reqId = createId("req");
    const btyId = createId("bty");
    const escId = createId("esc");
    const batId = createId("bat");
    const pit1 = createId("pit");
    const pit2 = createId("pit");

    db.videos.push({ id: vidId, userId: creator.id, user_id: creator.id, title: "Stale test" });
    db.reviewRequests.push({ id: reqId, videoId: vidId, video_id: vidId, userId: creator.id, user_id: creator.id, status: "open" });
    db.bounties.push({
      id: btyId,
      review_request_id: reqId,
      creator_user_id: creator.id,
      amount_cents: 1000,
      status: "settling",
      settling_started_at: new Date(now - STALE_SETTLING_TIMEOUT_MS - 60_000).toISOString(),
      asset: "USDC",
      chain_family: "solana",
      network: "devnet",
    });
    db.escrowIntents.push({ id: escId, bounty_id: btyId, creator_user_id: creator.id, rail: "solana_usdc", amount_cents: 1000, status: "funded", chain: "solana" });
    db.payoutBatches.push({ id: batId, bounty_id: btyId, escrow_intent_id: escId, creator_user_id: creator.id, total_cents: 965, platform_fee_cents: 35, winner_count: 2, status: "processing", chain: "solana" });
    db.payoutItems.push(
      { id: pit1, batch_id: batId, review_id: "rev_1", reviewer_user_id: rev1.id, amount_cents: 483, status: "paid", external_ref: "already-paid-sig" },
      { id: pit2, batch_id: batId, review_id: "rev_2", reviewer_user_id: rev2.id, amount_cents: 482, status: "pending", external_ref: "" },
    );

    // Calling settleBounty directly recovers stale settling and only pays pit2 (never touches pit1!)
    const settled = await settleBounty({ creatorUserId: creator.id, reviewRequestId: reqId });
    assert.equal(settled.ok, true);
    assert.equal(settled.payouts.length, 1);
    assert.equal(settled.payouts[0].itemId, pit2);
    assert.equal(db.payoutItems.find((p) => p.id === pit1).external_ref, "already-paid-sig");
    assert.equal(db.payoutItems.find((p) => p.id === pit2).status, "paid");
    assert.equal(db.bounties.find((b) => b.id === btyId).status, "settled");

    // recoverStaleSettlingBounties also flips stuck rows to settlement_partial
    const stuckId = createId("bty");
    db.bounties.push({
      id: stuckId,
      review_request_id: createId("req"),
      creator_user_id: creator.id,
      amount_cents: 1000,
      status: "settling",
      settling_started_at: new Date(now - STALE_SETTLING_TIMEOUT_MS - 10_000).toISOString(),
    });
    const rec = await recoverStaleSettlingBounties();
    assert.ok(rec.bountyIds.includes(stuckId));
    assert.equal(db.bounties.find((b) => b.id === stuckId).status, "settlement_partial");
  });

  it("supports env-configurable EVM RPC URLs and exports maxDuration = 60 on heavy routes", () => {
    const prevBase = process.env.EVM_RPC_URL_BASE;
    const prevMain = process.env.EVM_RPC_URL_MAINNET;
    try {
      process.env.EVM_RPC_URL_BASE = "https://base-mainnet.g.alchemy.com/v2/test";
      process.env.EVM_RPC_URL_MAINNET = "https://eth-mainnet.g.alchemy.com/v2/test";
      assert.equal(getEvmRpcUrl(8453), "https://base-mainnet.g.alchemy.com/v2/test");
      assert.equal(getEvmRpcUrl(1), "https://eth-mainnet.g.alchemy.com/v2/test");
      delete process.env.EVM_RPC_URL_BASE;
      assert.equal(getEvmRpcUrl(8453), "https://mainnet.base.org");
    } finally {
      if (prevBase === undefined) delete process.env.EVM_RPC_URL_BASE;
      else process.env.EVM_RPC_URL_BASE = prevBase;
      if (prevMain === undefined) delete process.env.EVM_RPC_URL_MAINNET;
      else process.env.EVM_RPC_URL_MAINNET = prevMain;
    }

    for (const rel of [
      "app/api/review-requests/[id]/bounty/settle/route.js",
      "app/api/review-requests/[id]/bounty/fund/route.js",
      "app/api/webhooks/helius/route.js",
      "app/api/solana/rpc/route.js",
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      assert.ok(src.includes("export const maxDuration = 60"), `Missing maxDuration on ${rel}`);
    }
  });
});

describe("Scaling Audit Pillar 5: Edge caching & 100% async distributed rate limiting", () => {
  it("uses checkRateLimitAsync across 100% of API routes and sets Cache-Control on public GET routes", () => {
    const routeFiles = walkRouteFiles(path.join(repoRoot, "app/api"));
    const syncOffenders = routeFiles.filter((f) => fs.readFileSync(f, "utf8").includes("checkRateLimit("));
    assert.deepEqual(syncOffenders, []);

    for (const rel of [
      "app/api/discover/videos/route.js",
      "app/api/discover/reviewers/route.js",
      "app/api/review-templates/route.js",
      "app/api/insights/genre/route.js",
      "app/api/videos/[id]/public/route.js",
    ]) {
      const src = fs.readFileSync(path.join(repoRoot, rel), "utf8");
      assert.ok(
        src.includes("public, s-maxage=15, stale-while-revalidate=60"),
        `Missing edge Cache-Control on ${rel}`,
      );
    }
  });
});
