import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { SESSION_TOKEN_TYPE, signSessionToken, verifySessionToken } from "../lib/auth/sessionToken.js";
import { getClaimSubject } from "../lib/auth/privy.js";
import { checkRateLimit, checkRateLimitAsync, resetRateLimitsForTests } from "../lib/security/rateLimit.js";
import {
  isPrivateOrReservedIp,
  isSafeHttpUrl,
  isSafeVideoBlobUrl,
  publicReviewerHandle,
  sanitizeDisplayName,
} from "../lib/api/validation.js";
import { buildFeedbackProofPayload, hashFeedbackProof } from "../lib/rmv/proof.js";
import { computeVideoReadiness } from "../lib/rmv/readiness.js";
import { buildEditSuggestions } from "../lib/rmv/editSuggestions.js";
import { buildPremiereCsvMarkers, secondsToSmpte } from "../lib/rmv/premiereMarkers.js";
import { hookClipUrl } from "../lib/rmv/hookClip.js";
import { summarizeReviewSet } from "../lib/rmv/summarize.js";
import {
  PLATFORM_FEE_BPS,
  computeBountyFeeSplit,
  computeRankWeights,
  distributeBountyNetOfFee,
  distributeEscrowCents,
  rankReviewsForBounty,
  scoreReview,
} from "../lib/rmv/bountyScoring.js";
import { schemaSql } from "../lib/db/schema.js";
import {
  normalizeUrlTarget,
  reviewRequestThreadTarget,
  videoThreadTarget,
} from "../lib/commentProtocol/target.js";
import {
  buildDomainEmbedSrc,
  buildEmbedScriptSnippet,
  buildOpenThreadHref,
  buildProtocolEmbedSrc,
  isTrustedEmbedMessageOrigin,
  resolveCommentProtocolEmbedOrigin,
} from "../lib/commentProtocol/embed.js";
import {
  VOTE_SCHEMA,
  VOTE_SIGNATURE_DOMAIN,
  buildSignatureMessageAsync,
  buildUnsignedCommentAsync,
  isContentAddressedCommentId,
  signWebSessionMessage,
  signWebVotePayload,
  verifyCommentLocally,
  verifyMerkleProofLocally,
  verifyVoteSignature,
} from "@commentzrus/protocol-sdk/browser";
import {
  flattenProtocolRoots,
  getCommentProtocolServerOrigin,
  safeArweaveUrl,
} from "../lib/commentProtocol/constants.js";
import { Keypair } from "@solana/web3.js";
import { resolvePanoramaAssetUrl } from "../lib/panoramaMarket.js";
import {
  canonicalYouTubeWatchUrl,
  extractYouTubeVideoId,
  isYouTubeUrl,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
} from "../lib/videoSource.js";
import {
  formatCodePrefix,
  generateOneTimeAccessCode,
  hashAccessCode,
  normalizeAccessCode,
  privateUnlockCookieName,
  signPrivateVideoUnlockToken,
  verifyPrivateVideoUnlockToken,
} from "../lib/rmv/accessCodes.js";
import { getStore } from "../lib/db/memoryStore.js";
import {
  deleteVideoForUser,
  ensureGuestEmailCommenter,
  ensureUser,
  getReviewVotesSummary,
  listOpenReviewRequestsForReviewer,
  listPublicReviewsForRequest,
  submitReview,
  syncProtocolUsernameIfUnset,
  toggleReviewVote,
  updateUserDisplayName,
} from "../lib/db/repositories.js";
import { listPublicVideos, updateVideoMeta } from "../lib/db/platformRepositories.js";
import {
  fundBountyEscrow,
  isTxRefUsed,
  saveCreatorReviewRanking,
} from "../lib/db/settlementRepositories.js";
import {
  createVideoAccessCodes,
  hasUserVideoAccessGrant,
  redeemVideoAccessCode,
  revokeVideoAccessCode,
} from "../lib/db/privateAccessRepositories.js";
import {
  getOrCreateDmThread,
  listDmMessages,
  listUserDmThreads,
  sendDmMessage,
} from "../lib/db/dmRepositories.js";
import {
  buildTipExplorerUrl,
  getTipSummary,
  recordUsdcTip,
  resolveRecipientTipWallets,
} from "../lib/db/tipRepositories.js";
import { centsToLamports, getPublicSolanaRpcUrl } from "../lib/solana/config.js";
import {
  EVM_CHAIN_CONFIG,
  EXECUTABLE_SOLANA_PROGRAM_IDS,
  PANORAMA_PROGRAM_IDS,
  SOLANA_NETWORK_CONFIG,
  buildSetSharesTypedData,
  decodeUint256Hex,
  encodeAvailableAllotmentCall,
  encodeWithdrawAllCall,
  isClaimableSolanaWallet,
  isValidAddressForFamily,
  isValidEvmAddress,
  isValidSolanaAddress,
} from "../lib/revenue/splitter.js";
import { extractProofCommitment } from "../lib/onchain/reviewAttestation.js";
import {
  ERC20_TRANSFER_TOPIC,
  browserSolanaRpcUrl,
  buildDualChainUsdcEscrowInfo,
  centsToMicroUsdc,
  computeSplTokenDelta,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  normalizeTxRef,
  resolveCanonicalEvmUsdcConfig,
  resolveCanonicalSolanaUsdcMint,
  encodeErc20BalanceOfCall,
  encodeErc20TransferCall,
  formatMicroUsdc,
  parseErc20TransferLogs,
} from "../lib/usdc/escrow.js";

describe("Auth & Session hardening", () => {
  it("signs, verifies, and rejects tampered or expired tokens", () => {
    const token = signSessionToken({ userId: "usr_123", privyUserId: "did:privy:abc" }, 60);
    const verified = verifySessionToken(token);
    assert.equal(verified?.userId, "usr_123");
    assert.equal(verified?.privyUserId, "did:privy:abc");

    // Tampered payload
    const [raw, sig] = token.split(".");
    assert.equal(verifySessionToken(`${raw}x.${sig}`), null);
    assert.equal(verifySessionToken("not-a-valid-token"), null);
    assert.equal(verifySessionToken("a.b.c"), null);

    // Expired token
    const expired = signSessionToken({ userId: "usr_123" }, -10);
    assert.equal(verifySessionToken(expired), null);
  });

  it("extracts Privy claim subject from userId or sub", () => {
    assert.equal(getClaimSubject({ userId: "did:privy:111" }), "did:privy:111");
    assert.equal(getClaimSubject({ sub: "did:privy:222" }), "did:privy:222");
    assert.equal(getClaimSubject({}), "");
  });
});

describe("Database schema DDL order", () => {
  it("creates rmv_feedback_proofs and rmv_feedback_nfts before altering them", () => {
    const createProofs = schemaSql.indexOf("create table if not exists rmv_feedback_proofs");
    const alterProofs = schemaSql.indexOf("alter table rmv_feedback_proofs");
    assert.ok(createProofs > -1 && alterProofs > createProofs);

    const createNfts = schemaSql.indexOf("create table if not exists rmv_feedback_nfts");
    const alterNfts = schemaSql.indexOf("alter table rmv_feedback_nfts");
    assert.ok(createNfts > -1 && alterNfts > createNfts);

    const createPayouts = schemaSql.indexOf("create table if not exists rmv_payout_destinations");
    const alterPayouts = schemaSql.indexOf("alter table rmv_payout_destinations");
    assert.ok(createPayouts > -1 && alterPayouts > createPayouts);

    const createBounties = schemaSql.indexOf("create table if not exists rmv_bounties");
    const alterBounties = schemaSql.indexOf("alter table rmv_bounties");
    assert.ok(createBounties > -1 && alterBounties > createBounties);

    const createBatches = schemaSql.indexOf("create table if not exists rmv_payout_batches");
    const alterBatches = schemaSql.indexOf("alter table rmv_payout_batches");
    assert.ok(createBatches > -1 && alterBatches > createBatches);
  });
});

describe("Proof hashing", () => {
  it("changes hash when body text changes even with identical length, and is key-order stable", () => {
    const p1 = buildFeedbackProofPayload({
      reviewId: "rev_1",
      reviewerUserId: "usr_1",
      body: "Great opening hook!",
      scores: { hook: 5, pacing: 4, clarity: 4, emotion: 3, conversion: 3 },
      keepWatching: "yes",
      createdAt: "2026-11-24T12:00:00.000Z",
    });
    const p2 = buildFeedbackProofPayload({
      reviewId: "rev_1",
      reviewerUserId: "usr_1",
      body: "Awful opening hook!", // same length, different text
      scores: { conversion: 3, emotion: 3, clarity: 4, pacing: 4, hook: 5 },
      keepWatching: "yes",
      createdAt: "2026-11-24T12:00:00Z",
    });
    assert.notEqual(hashFeedbackProof(p1), hashFeedbackProof(p2));

    const p1Reordered = buildFeedbackProofPayload({
      reviewId: "rev_1",
      reviewerUserId: "usr_1",
      body: "Great opening hook!",
      scores: { conversion: 3, emotion: 3, clarity: 4, pacing: 4, hook: 5 },
      keepWatching: "YES",
      createdAt: new Date("2026-11-24T12:00:00.000Z"),
    });
    assert.equal(hashFeedbackProof(p1), hashFeedbackProof(p1Reordered));
  });
});

describe("Solana bounty & scoring fairness", () => {
  it("never distributes more cents than funded escrow and accurately deducts 3.5% platform fee", () => {
    const shares = distributeEscrowCents(100, 3);
    assert.deepEqual(shares, [34, 33, 33]);
    assert.equal(
      shares.reduce((a, b) => a + b, 0),
      100,
    );
    assert.deepEqual(distributeEscrowCents(2, 5), []);

    // 3.5% platform fee (350 bps)
    assert.equal(PLATFORM_FEE_BPS, 350);
    const hundred = computeBountyFeeSplit(10_000); // $100.00
    assert.equal(hundred.feeCents, 350); // $3.50
    assert.equal(hundred.netPoolCents, 9_650); // $96.50
    assert.equal(hundred.feeCents + hundred.netPoolCents, hundred.grossCents);

    const twentyFive = distributeBountyNetOfFee(2_500, 3); // $25.00 split among 3 winners
    assert.equal(twentyFive.feeCents, 88); // $0.88 (3.5%)
    assert.equal(twentyFive.netPoolCents, 2_412); // $24.12
    assert.deepEqual(twentyFive.shares, [804, 804, 804]);
    assert.equal(
      twentyFive.feeCents + twentyFive.shares.reduce((a, b) => a + b, 0),
      2_500,
    );
  });

  it("supports rank-weighted payouts where #1 gets 3x avg and #N gets 1/3 avg while summing exactly", () => {
    for (const n of [10, 20, 40, 100]) {
      const weights = computeRankWeights(n, "weighted");
      const mean = weights.reduce((a, b) => a + b, 0) / n;
      assert.ok(Math.abs(mean - 1) < 1e-6, `mean weight should be 1 for N=${n}`);
      assert.ok(Math.abs(weights[0] - 3) < 1e-6, `top weight should be 3 for N=${n}`);
      assert.ok(Math.abs(weights[n - 1] - 1 / 3) < 1e-6, `bottom weight should be 1/3 for N=${n}`);

      const grossCents = 100_000; // $1,000.00
      const res = distributeBountyNetOfFee(grossCents, n, PLATFORM_FEE_BPS, "weighted");
      assert.equal(res.splitMode, "weighted");
      assert.equal(res.shares.length, n);
      assert.equal(res.shares.reduce((a, b) => a + b, 0), res.netPoolCents);

      const avg = res.netPoolCents / n;
      assert.ok(Math.abs(res.topPayoutCents - avg * 3) <= 1.5, `top payout ~3x avg for N=${n}`);
      assert.ok(Math.abs(res.bottomPayoutCents - avg / 3) <= 1.5, `bottom payout ~1/3 avg for N=${n}`);
      for (let i = 1; i < res.shares.length; i += 1) {
        assert.ok(res.shares[i - 1] >= res.shares[i], `monotonically non-increasing for N=${n}`);
      }
    }
  });

  it("ranks constructive detailed critiques higher than 5/5 spam", () => {
    const spam = scoreReview({
      scores: { hook: 5, pacing: 5, clarity: 5, emotion: 5, conversion: 5 },
      body: "good ".repeat(80),
      keep_watching: "yes",
    });
    const thoughtful = scoreReview({
      scores: { hook: 4, pacing: 2, clarity: 3, emotion: 4, conversion: 2 },
      body: "The opening visual grabs attention immediately, but the middle explanation drags for fifteen seconds. Cutting the secondary product tangent and placing a cleaner end-card CTA would noticeably improve retention and conversion.",
      keep_watching: "maybe",
    });
    assert.ok(thoughtful > spam, `Expected thoughtful (${thoughtful}) > spam (${spam})`);
  });

  it("handles NaN or 0 in centsToLamports safely and never leaks private SOLANA_RPC_URL", () => {
    assert.equal(centsToLamports(0), 0);
    assert.equal(centsToLamports(-50), 0);
    assert.equal(centsToLamports("not-a-number"), 0);
    assert.ok(centsToLamports(500) >= 500);
    const pubUrl = getPublicSolanaRpcUrl();
    assert.ok(pubUrl.startsWith("https://"));
  });
});

describe("RMV helpers & sanitization", () => {
  it("computes insufficient_data when no scored reviews exist", () => {
    const r = computeVideoReadiness([{ body: "No scores here", scores: {} }]);
    assert.equal(r.score, null);
    assert.equal(r.label, "insufficient_data");
  });

  it("formats hook window >= 10 seconds properly in edit suggestions", () => {
    const res = buildEditSuggestions([{ scores: { hook: 2, pacing: 4, clarity: 4, emotion: 4, conversion: 4 } }], 30);
    assert.ok(res.suggestions[0].includes("0:00–0:30"), `Got: ${res.suggestions[0]}`);
  });

  it("escapes CSV formula injection and newlines in Premiere markers", () => {
    const csv = buildPremiereCsvMarkers({
      videoTitle: "=SUM(A1:A2)\nInjected",
      reviews: [{ body: "+cmd|' /C calc'!A0, normal" }],
    });
    assert.ok(!csv.includes("\n=SUM"));
    assert.ok(csv.includes("'+cmd"));
    assert.ok(csv.includes("'=SUM(A1:A2) Injected"));
  });

  it("rejects javascript: URLs in hookClipUrl and URL validators", () => {
    assert.equal(hookClipUrl("javascript:alert(1)", 10), "");
    assert.equal(hookClipUrl("https://cdn.example.com/v.mp4", 15), "https://cdn.example.com/v.mp4#t=0,15");
    assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
    assert.equal(isSafeVideoBlobUrl("http://localhost:3000/v.mp4"), false);
    assert.equal(isSafeVideoBlobUrl("https://blob.vercel-storage.com/video.mp4"), true);
    assert.equal(resolvePanoramaAssetUrl("javascript:alert(1)"), "");
  });

  it("never duplicates the same review in heuristic topIssues and topStrengths", async () => {
    const prevKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const sum = await summarizeReviewSet([
        { body: "Weak hook", scores: { hook: 2, pacing: 2, clarity: 2, emotion: 2, conversion: 2 } },
        { body: "Strong cut", scores: { hook: 5, pacing: 4, clarity: 5, emotion: 4, conversion: 4 } },
      ]);
      assert.equal(sum.topIssues.length, 1);
      assert.equal(sum.topStrengths.length, 1);
      assert.ok(sum.topIssues[0].includes("Weak hook"));
      assert.ok(sum.topStrengths[0].includes("Strong cut"));
    } finally {
      if (prevKey) process.env.OPENAI_API_KEY = prevKey;
    }
  });

  it("anonymizes reviewer handles without leaking personal emails", () => {
    const h = publicReviewerHandle("usr_abcdef1234", "alice@example.com");
    assert.ok(!h.includes("@"));
    assert.ok(!h.includes("alice"));
  });

  it("anchors Comment Protocol thread target to canonical origin and safely flattens sparse nodes", () => {
    const t = reviewRequestThreadTarget("req_abc");
    assert.equal(t.id, "https://ratemyvideo.xyz/review-requests/req_abc");
    const flat = flattenProtocolRoots([{ id: "c1", body: "hello", score: 2 }]);
    assert.equal(flat[0].author, "anonymous");
    assert.deepEqual(flat[0].replies, []);
  });

  it("enforces rate limits cleanly (sync and async fallback)", async () => {
    resetRateLimitsForTests();
    assert.equal(checkRateLimit("test_key", 2, 60_000), true);
    assert.equal(checkRateLimit("test_key", 2, 60_000), true);
    assert.equal(checkRateLimit("test_key", 2, 60_000), false);
    assert.equal(await checkRateLimitAsync("async_key", 1, 60_000), true);
    assert.equal(await checkRateLimitAsync("async_key", 1, 60_000), false);
  });

  it("emits real SMPTE timecodes for timestamped Premiere markers", () => {
    assert.equal(secondsToSmpte(0), "00:00:00:00");
    assert.equal(secondsToSmpte(75), "00:01:15:00");
    const csv = buildPremiereCsvMarkers({
      videoTitle: "Cut A",
      reviews: [
        {
          body: "Strong hook overall",
          timestamps: [{ seconds: 12, note: "Tighten transition here" }],
        },
      ],
    });
    assert.ok(csv.includes("00:00:12:00"), `Expected SMPTE 00:00:12:00 in:\n${csv}`);
    assert.ok(csv.includes("Tighten transition here"));
  });

  it("strips embedded URL credentials and rejects newlines in Comment Protocol targets", () => {
    const clean = normalizeUrlTarget("https://user:pass@ratemyvideo.xyz/review-requests/abc?utm_source=x");
    assert.equal(clean, "https://ratemyvideo.xyz/review-requests/abc");
    assert.throws(() => normalizeUrlTarget("https://ratemyvideo.xyz/a\nb"));
    assert.throws(() => normalizeUrlTarget("javascript:alert(1)"));
  });
});

describe("FTDP MultiSplitter dual-chain USDC & Solana program-ID safety", () => {
  const wallet = "0x1111111111111111111111111111111111111111";
  const usdc = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
  const splitter = "0x2222222222222222222222222222222222222222";

  it("validates EVM addresses and rejects zero address", () => {
    assert.equal(isValidEvmAddress(wallet), true);
    assert.equal(isValidEvmAddress("0x0000000000000000000000000000000000000000"), false);
    assert.equal(isValidEvmAddress("not-an-address"), false);
  });

  it("encodes availableAllotment & withdrawAll calldata and decodes uint256", () => {
    const call = encodeAvailableAllotmentCall(wallet, usdc);
    assert.ok(call.startsWith("0xaf8380b0"));
    assert.equal(call.length, 10 + 64 + 64);

    const wd = encodeWithdrawAllCall(wallet, usdc);
    assert.ok(wd.startsWith("0x09cae2c8"));
    assert.equal(decodeUint256Hex("0x0f4240"), 1_000_000n);
  });

  it("builds EIP-712 SetSharesMulti typed data in canonical (updates, nonce, deadline) order with protocol-neutral domain", () => {
    const td = buildSetSharesTypedData({
      chainId: 84532,
      splitterAddress: splitter,
      updates: [{ shareholder: wallet, shares: 80 }],
      nonce: 3,
      deadline: 1900000000,
    });
    assert.equal(td.domain.name, "FTDPAdminSplitter");
    assert.equal(td.primaryType, "SetSharesMulti");
    assert.deepEqual(
      td.types.SetSharesMulti.map((f) => f.name),
      ["updates", "nonce", "deadline"],
    );
    assert.equal(td.message.updates[0].shares, "80");
  });

  it("supports dual-chain Solana SPL USDC and Ethereum/Base ERC20 USDC configs and rejects executable Solana program IDs", () => {
    const solUsdcMainnet = SOLANA_NETWORK_CONFIG["mainnet-beta"].usdcMint;
    const solUsdcDevnet = SOLANA_NETWORK_CONFIG.devnet.usdcMint;

    assert.equal(isValidSolanaAddress(solUsdcMainnet), true);
    assert.equal(isValidSolanaAddress(solUsdcDevnet), true);
    assert.equal(isValidSolanaAddress(wallet), false);
    assert.equal(isValidSolanaAddress("0OIl-invalid-base58-chars-1234567890"), false);
    assert.equal(isValidSolanaAddress("too-short"), false);

    // Every known executable Solana program ID must be rejected as a claimable wallet
    for (const progId of EXECUTABLE_SOLANA_PROGRAM_IDS) {
      assert.equal(isClaimableSolanaWallet(progId), false, `Expected ${progId} to be rejected`);
      assert.equal(isValidAddressForFamily("solana", progId), false, `Expected ${progId} rejected by family validator`);
    }
    assert.equal(isClaimableSolanaWallet(PANORAMA_PROGRAM_IDS["mainnet-beta"].market), false);
    assert.equal(isClaimableSolanaWallet(PANORAMA_PROGRAM_IDS["mainnet-beta"].splitter), false);
    assert.equal(isClaimableSolanaWallet("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), false);
    assert.equal(isClaimableSolanaWallet("11111111111111111111111111111111"), false);

    assert.equal(isValidAddressForFamily("solana", solUsdcMainnet), true);
    assert.equal(isValidAddressForFamily("solana", wallet), false);
    assert.equal(isValidAddressForFamily("evm", wallet), true);
    assert.equal(isValidAddressForFamily("evm", solUsdcMainnet), false);

    for (const cid of [1, 11155111, 8453, 84532]) {
      assert.ok(EVM_CHAIN_CONFIG[cid], `Missing EVM_CHAIN_CONFIG[${cid}]`);
      assert.equal(isValidEvmAddress(EVM_CHAIN_CONFIG[cid].usdcAddress), true);
    }
  });
});

describe("Comment Protocol commitTxSignature proof extraction", () => {
  it("extracts commitTxSignature, nested batch signature, legacy solana_tx, and verifiedOnChain fallback", () => {
    const modern = extractProofCommitment({
      commitTxSignature: "5xYzAbCdEfGh123456789",
      onChainBatchId: "batch_42",
      cid: "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi",
    });
    assert.equal(modern.solanaTx, "5xYzAbCdEfGh123456789");
    assert.equal(modern.solanaRecord, "batch_42");
    assert.equal(modern.commitmentStatus, "committed");
    assert.ok(modern.cid.startsWith("bafy"));

    const nested = extractProofCommitment({
      batch: { id: "batch_99", commitTxSignature: "9NestedSigABC" },
    });
    assert.equal(nested.solanaTx, "9NestedSigABC");
    assert.equal(nested.solanaRecord, "batch_99");
    assert.equal(nested.commitmentStatus, "committed");

    const legacy = extractProofCommitment({
      solana_tx: "LegacyTx123",
      solana_record: "RecPubkey123",
      leaf_hash: "0xdeadbeef",
      commitment_status: "finalized",
    });
    assert.equal(legacy.solanaTx, "LegacyTx123");
    assert.equal(legacy.solanaRecord, "RecPubkey123");
    assert.equal(legacy.leafHash, "0xdeadbeef");
    assert.equal(legacy.commitmentStatus, "finalized");

    const pendingSig = extractProofCommitment({ verifiedOnChain: true });
    assert.equal(pendingSig.solanaTx, "");
    assert.equal(pendingSig.commitmentStatus, "verified");

    const empty = extractProofCommitment(null);
    assert.equal(empty.commitmentStatus, "indexed");
    assert.equal(empty.solanaTx, "");
  });
});

describe("Comment Protocol developer embed builder & video link targets", () => {
  it("anchors shareable video link pages to canonical /videos/[id] URLs", () => {
    const t = videoThreadTarget("vid_abc123");
    assert.equal(t.type, "url");
    assert.equal(t.id, "https://ratemyvideo.xyz/videos/vid_abc123");
  });

  it("builds exact /embed/protocol and /embed/{domain} iframe URLs and embed.js snippets", () => {
    const targetUrl = "https://ratemyvideo.xyz/videos/vid_abc123?utm_source=twitter";
    const protoSrc = buildProtocolEmbedSrc({
      targetUrl,
      appId: "ratemyvideo",
      theme: "light",
      embedId: "cp_rmv_1",
    });
    const parsedProto = new URL(protoSrc);
    assert.equal(parsedProto.origin, "https://www.commentprotocol.com");
    assert.equal(parsedProto.pathname, "/embed/protocol");
    assert.equal(parsedProto.searchParams.get("url"), "https://ratemyvideo.xyz/videos/vid_abc123");
    assert.equal(parsedProto.searchParams.get("appId"), "ratemyvideo");
    assert.equal(parsedProto.searchParams.get("theme"), "light");
    assert.equal(parsedProto.searchParams.get("embedId"), "cp_rmv_1");

    const domainSrc = buildDomainEmbedSrc({
      domain: "www.ratemyvideo.xyz",
      targetUrl,
      theme: "dark",
      embedId: "cp_rmv_2",
    });
    const parsedDomain = new URL(domainSrc);
    assert.equal(parsedDomain.pathname, "/embed/ratemyvideo.xyz");
    assert.equal(parsedDomain.searchParams.get("theme"), "dark");
    assert.equal(parsedDomain.searchParams.get("url"), "https://ratemyvideo.xyz/videos/vid_abc123");

    const scriptProto = buildEmbedScriptSnippet({
      mode: "protocol",
      targetUrl,
      appId: "ratemyvideo",
      height: 480,
    });
    assert.ok(scriptProto.includes('src="https://www.commentprotocol.com/embed.js"'));
    assert.ok(scriptProto.includes('data-mode="protocol"'));
    assert.ok(scriptProto.includes('data-url="https://ratemyvideo.xyz/videos/vid_abc123"'));
    assert.ok(scriptProto.includes('data-app="ratemyvideo"'));
    assert.ok(scriptProto.includes('data-height="480"'));

    const scriptDomain = buildEmbedScriptSnippet({
      mode: "domain",
      domain: "ratemyvideo.xyz",
      targetUrl,
      theme: "dark",
    });
    assert.ok(scriptDomain.includes('data-domain="ratemyvideo.xyz"'));
    assert.ok(scriptDomain.includes('data-theme="dark"'));

    const openHref = buildOpenThreadHref(targetUrl);
    assert.equal(
      openHref,
      "https://www.commentprotocol.com/thread/ratemyvideo.xyz?url=https%3A%2F%2Fratemyvideo.xyz%2Fvideos%2Fvid_abc123",
    );
  });

  it("validates trusted embed origins and rejects untrusted postMessage origins", () => {
    assert.equal(resolveCommentProtocolEmbedOrigin("https://evil.example"), "https://www.commentprotocol.com");
    assert.equal(resolveCommentProtocolEmbedOrigin("https://commentprotocol.com"), "https://www.commentprotocol.com");
    assert.equal(resolveCommentProtocolEmbedOrigin("http://localhost:3000"), "http://localhost:3000");

    assert.equal(isTrustedEmbedMessageOrigin("https://www.commentprotocol.com"), true);
    assert.equal(isTrustedEmbedMessageOrigin("https://commentprotocol.com"), true);
    assert.equal(isTrustedEmbedMessageOrigin("https://evil.example"), false);
    assert.equal(isTrustedEmbedMessageOrigin(""), false);
  });
});

describe("Dual-chain ETH & Solana USDC bounty escrow", () => {
  const fromEvm = "0x1111111111111111111111111111111111111111";
  const toEvm = "0x2222222222222222222222222222222222222222";
  const usdcEvm = EVM_CHAIN_CONFIG[8453].usdcAddress;
  const solMint = SOLANA_NETWORK_CONFIG.devnet.usdcMint;
  const solOwner = "11111111111111111111111111111111";

  it("converts USD cents to 6-decimal micro-USDC accurately", () => {
    assert.equal(centsToMicroUsdc(2500), 25_000_000n);
    assert.equal(centsToMicroUsdc(100), 1_000_000n);
    assert.equal(centsToMicroUsdc(0), 0n);
    assert.equal(centsToMicroUsdc(-50), 0n);
    assert.equal(formatMicroUsdc(25_000_000n), "25.00 USDC");
  });

  it("encodes ERC20 balanceOf / transfer calldata and verifies ERC20 Transfer logs", () => {
    const bal = encodeErc20BalanceOfCall(fromEvm);
    assert.ok(bal.startsWith("0x70a08231"));
    assert.equal(bal.length, 10 + 64);

    const xfer = encodeErc20TransferCall(toEvm, 25_000_000n);
    assert.ok(xfer.startsWith("0xa9059cbb"));
    assert.equal(xfer.length, 10 + 64 + 64);

    const fromTopic = `0x${fromEvm.slice(2).padStart(64, "0")}`;
    const toTopic = `0x${toEvm.slice(2).padStart(64, "0")}`;
    const total = parseErc20TransferLogs({
      tokenAddress: usdcEvm,
      fromWallet: fromEvm,
      toTreasury: toEvm,
      logs: [
        // Matching transfer of 25 USDC (0x17d7840 = 25,000,000)
        { address: usdcEvm, topics: [ERC20_TRANSFER_TOPIC, fromTopic, toTopic], data: "0x017d7840" },
        // Unrelated token contract (must be ignored)
        {
          address: "0x9999999999999999999999999999999999999999",
          topics: [ERC20_TRANSFER_TOPIC, fromTopic, toTopic],
          data: "0x05f5e100",
        },
      ],
    });
    assert.equal(total, 25_000_000n);
  });

  it("derives SPL ATA, builds CreateIdempotent + TransferChecked instructions, and computes token deltas", () => {
    const ata = deriveAssociatedTokenAddress(solOwner, solMint);
    assert.equal(isValidSolanaAddress(ata.toBase58()), true);

    const createIx = createAssociatedTokenAccountIdempotentInstruction({
      payer: solOwner,
      ata,
      owner: solOwner,
      mint: solMint,
    });
    assert.equal(createIx.keys.length, 6);
    assert.equal(createIx.data[0], 1);

    const xferIx = createSplTransferCheckedInstruction({
      sourceAta: ata,
      mint: solMint,
      destinationAta: ata,
      owner: solOwner,
      amountMicroUsdc: 25_000_000n,
    });
    assert.equal(xferIx.keys.length, 4);
    assert.equal(xferIx.data.length, 10);
    assert.equal(xferIx.data[0], 12);
    assert.equal(xferIx.data[9], 6);
    const dv = new DataView(xferIx.data.buffer, xferIx.data.byteOffset, xferIx.data.byteLength);
    assert.equal(dv.getBigUint64(1, true), 25_000_000n);

    const delta = computeSplTokenDelta({
      owner: "TreasuryPubkey111",
      mint: solMint,
      preTokenBalances: [{ owner: "TreasuryPubkey111", mint: solMint, uiTokenAmount: { amount: "1000000" } }],
      postTokenBalances: [{ owner: "TreasuryPubkey111", mint: solMint, uiTokenAmount: { amount: "26000000" } }],
    });
    assert.equal(delta, 25_000_000n);
  });
});

describe("YouTube video link parsing and embed URLs", () => {
  it("extracts valid 11-char IDs from watch, youtu.be, shorts, live, and embed links", () => {
    assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ?si=abc"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://m.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://www.youtube.com/live/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(extractYouTubeVideoId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
    assert.equal(isYouTubeUrl("https://youtu.be/dQw4w9WgXcQ"), true);
  });

  it("rejects non-YouTube hosts, javascript: URIs, and malformed IDs", () => {
    assert.equal(extractYouTubeVideoId("https://evil.com/watch?v=dQw4w9WgXcQ"), "");
    assert.equal(extractYouTubeVideoId("https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ"), "");
    assert.equal(extractYouTubeVideoId("javascript:alert(1)"), "");
    assert.equal(extractYouTubeVideoId("https://youtu.be/short"), "");
    assert.equal(isYouTubeUrl("https://blob.vercel-storage.com/video.mp4"), false);
  });

  it("builds canonical watch, thumbnail, and privacy-enhanced embed URLs with hook window", () => {
    assert.equal(canonicalYouTubeWatchUrl("dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    assert.equal(youtubeThumbnailUrl("dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    const hookEmbed = new URL(youtubeEmbedUrl("dQw4w9WgXcQ", { reviewMode: "hook", hookSeconds: 15, startSeconds: 3 }));
    assert.equal(hookEmbed.origin, "https://www.youtube-nocookie.com");
    assert.equal(hookEmbed.pathname, "/embed/dQw4w9WgXcQ");
    assert.equal(hookEmbed.searchParams.get("end"), "15");
    assert.equal(hookEmbed.searchParams.get("start"), "3");
  });
});

describe("AI pre-ranking with creator final-say re-ranking", () => {
  const sampleReviews = [
    {
      id: "rev_spam",
      body: "5/5 great video!",
      scores: { hook: 5, pacing: 5, clarity: 5, emotion: 5, conversion: 5 },
      keep_watching: "yes",
      credibility_score: 0,
    },
    {
      id: "rev_deep",
      body: "The opening three seconds lose momentum because the title card lingers too long before showing the actual product transformation. Cut the intro by two seconds, tighten the audio cut at 0:14, and move the social proof overlay earlier so viewers immediately understand why this tool saves editing time.",
      scores: { hook: 3, pacing: 4, clarity: 5, emotion: 4, conversion: 3 },
      keep_watching: "maybe",
      credibility_score: 80,
    },
    {
      id: "rev_mid",
      body: "Solid pacing in the middle section, though the CTA text at the end flashes too quickly on mobile screens to read cleanly.",
      scores: { hook: 4, pacing: 4, clarity: 3, emotion: 4, conversion: 2 },
      keep_watching: "yes",
      credibility_score: 40,
    },
  ];

  it("pre-ranks reviews by AI relevance & effort (placing deep critique above lazy 5/5 spam)", () => {
    const ranked = rankReviewsForBounty(sampleReviews);
    assert.deepEqual(
      ranked.map((r) => r.id),
      ["rev_deep", "rev_mid", "rev_spam"],
    );
    assert.equal(ranked[0].ai_rank, 1);
    assert.equal(ranked[0].final_rank, 1);
  });

  it("lets the creator override the AI pre-rank via persisted creator_rank or Finish Campaign order", () => {
    const withStoredRank = sampleReviews.map((r) =>
      r.id === "rev_mid" ? { ...r, creator_rank: 1 } : r.id === "rev_deep" ? { ...r, creator_rank: 2 } : r,
    );
    const storedRanked = rankReviewsForBounty(withStoredRank);
    assert.deepEqual(
      storedRanked.map((r) => r.id),
      ["rev_mid", "rev_deep", "rev_spam"],
    );
    assert.equal(storedRanked[0].ai_rank, 2);
    assert.equal(storedRanked[0].final_rank, 1);

    // Explicit order passed at Finish Campaign supersedes stored rank
    const finishRanked = rankReviewsForBounty(withStoredRank, ["rev_deep", "rev_mid", "rev_spam"]);
    assert.deepEqual(
      finishRanked.map((r) => r.id),
      ["rev_deep", "rev_mid", "rev_spam"],
    );
  });
});

describe("Public/private video links, one-time access codes, and direct messages", () => {
  it("generates, normalizes, hashes one-time codes and verifies video-scoped unlock tokens", () => {
    const code = generateOneTimeAccessCode();
    assert.match(code, /^RMV-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    const norm = normalizeAccessCode(` ${code.toLowerCase()} `);
    assert.equal(norm.length, 8);
    assert.equal(hashAccessCode(code), hashAccessCode(norm));
    assert.equal(formatCodePrefix(code), `RMV-${norm.slice(0, 4)}-••••`);

    const cookieName = privateUnlockCookieName("vid_secret123");
    assert.equal(cookieName, "rmv_unlock_vid_secret123");

    const tok = signPrivateVideoUnlockToken("vid_secret123", "vac_1");
    assert.equal(verifyPrivateVideoUnlockToken(tok, "vid_secret123")?.codeId, "vac_1");
    assert.equal(verifyPrivateVideoUnlockToken(tok, "vid_other"), null);
  });

  it("hides private videos from Discover, enforces single-use code redemption, and delivers DM private invites", async () => {
    const db = getStore();
    const creatorId = "usr_creator_dm_test";
    const reviewerId = "usr_reviewer_dm_test";
    const intruderId = "usr_intruder_dm_test";
    db.users.push(
      { id: creatorId, privyUserId: "privy_c", email: "", wallet: "" },
      { id: reviewerId, privyUserId: "privy_r", email: "", wallet: "" },
      { id: intruderId, privyUserId: "privy_i", email: "", wallet: "" },
    );

    const pubVid = {
      id: "vid_pub_vis_test",
      userId: creatorId,
      user_id: creatorId,
      title: "Public Launch Cut",
      description: "",
      blob_url: "https://youtu.be/dQw4w9WgXcQ",
      is_public: true,
      isPublic: true,
      visibility: "public",
      require_access_code: false,
      createdAt: new Date().toISOString(),
    };
    const privVid = {
      id: "vid_priv_vis_test",
      userId: creatorId,
      user_id: creatorId,
      title: "Secret Director Cut",
      description: "",
      blob_url: "https://youtu.be/dQw4w9WgXcQ",
      is_public: false,
      isPublic: false,
      visibility: "private",
      require_access_code: true,
      createdAt: new Date().toISOString(),
    };
    db.videos.push(pubVid, privVid);

    // Discover must list ONLY public videos, never private videos
    const publicList = await listPublicVideos(50);
    assert.ok(publicList.some((v) => v.id === pubVid.id));
    assert.ok(!publicList.some((v) => v.id === privVid.id));

    // Toggling visibility updates both is_public and require_access_code cleanly
    const toggled = await updateVideoMeta({
      userId: creatorId,
      videoId: privVid.id,
      visibility: "private",
      requireAccessCode: true,
    });
    assert.equal(toggled.ok, true);
    assert.equal(toggled.video.visibility, "private");
    assert.equal(toggled.video.require_access_code, true);

    // Direct Message with attached private video invite auto-mints a recipient-locked one-time code
    const threadRes = await getOrCreateDmThread({ userId: creatorId, peerUserId: reviewerId });
    assert.equal(threadRes.ok, true);

    const dmRes = await sendDmMessage({
      threadId: threadRes.thread.id,
      fromUserId: creatorId,
      body: "Loved your last review — check out this private cut!",
      inviteVideoId: privVid.id,
      generateOneTimeCode: true,
    });
    assert.equal(dmRes.ok, true);
    assert.ok(dmRes.message.invite?.accessCode?.startsWith("RMV-"));

    const threadsForReviewer = await listUserDmThreads(reviewerId);
    assert.ok(threadsForReviewer.some((t) => t.id === threadRes.thread.id));

    const msgs = await listDmMessages({ threadId: threadRes.thread.id, userId: reviewerId });
    assert.equal(msgs.messages.length, 1);
    const inviteCode = msgs.messages[0].invite.accessCode;

    // A different signed-in account cannot steal a recipient-locked DM code
    const stolen = await redeemVideoAccessCode({
      videoId: privVid.id,
      code: inviteCode,
      userId: intruderId,
    });
    assert.equal(stolen.ok, false);

    // Intended recipient redeems once -> succeeds and receives persistent grant
    const firstRedeem = await redeemVideoAccessCode({
      videoId: privVid.id,
      code: inviteCode,
      userId: reviewerId,
    });
    assert.equal(firstRedeem.ok, true);
    assert.equal(await hasUserVideoAccessGrant({ videoId: privVid.id, userId: reviewerId }), true);

    // One-time code cannot be reused a second time
    const secondRedeem = await redeemVideoAccessCode({
      videoId: privVid.id,
      code: inviteCode,
      userId: reviewerId,
    });
    assert.equal(secondRedeem.ok, false);

    // Standalone batch generation also works and burns on first use
    const batch = await createVideoAccessCodes({
      videoId: privVid.id,
      creatorUserId: creatorId,
      count: 2,
      label: "VIP",
    });
    assert.equal(batch.ok, true);
    assert.equal(batch.codes.length, 2);
  });
});

describe("Direct USDC tipping (Solana SPL USDC & Ethereum/Base ERC20 USDC)", () => {
  it("resolves claimable tip wallets (rejecting executable Solana program IDs), records tips once, and summarizes totals", async () => {
    const db = getStore();
    const recipientId = "usr_tip_recipient_1";
    const validSolWallet = "AhfHKkMaqAxjNFQet2LdNzEKqTegYA4Wf82iYRSsKiP6";
    const validEvmWallet = "0x3333333333333333333333333333333333333333";

    db.users.push({ id: recipientId, privyUserId: "privy_tip_1", email: "", wallet: validEvmWallet });
    db.payoutAccounts.push(
      // Executable program ID must be ignored
      {
        id: "pay_bad_prog",
        userId: recipientId,
        handle: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
        status: "active",
        is_default: true,
      },
      {
        id: "pay_good_sol",
        userId: recipientId,
        handle: validSolWallet,
        status: "active",
        is_default: false,
      },
    );

    const wallets = await resolveRecipientTipWallets(recipientId);
    assert.equal(wallets.solanaWallet, validSolWallet);
    assert.equal(wallets.evmWallet, validEvmWallet);

    const first = await recordUsdcTip({
      fromUserId: "usr_tipper_1",
      toUserId: recipientId,
      videoId: "vid_tip_1",
      amountCents: 500,
      chainFamily: "solana",
      network: "mainnet-beta",
      toWallet: validSolWallet,
      txRef: "5TipSigUniqueSolana123456789",
      note: "Awesome hook breakdown!",
    });
    assert.equal(first.ok, true);
    assert.ok(first.tip.explorerUrl.startsWith("https://solscan.io/tx/5TipSigUniqueSolana123456789"));

    // Duplicate txRef must be rejected
    const replay = await recordUsdcTip({
      fromUserId: "usr_tipper_1",
      toUserId: recipientId,
      videoId: "vid_tip_1",
      amountCents: 500,
      chainFamily: "solana",
      network: "mainnet-beta",
      toWallet: validSolWallet,
      txRef: "5TipSigUniqueSolana123456789",
    });
    assert.equal(replay.ok, false);

    // Executable program ID destination must be rejected
    const badDest = await recordUsdcTip({
      toUserId: recipientId,
      videoId: "vid_tip_1",
      amountCents: 500,
      chainFamily: "solana",
      toWallet: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      txRef: "5TipSigDifferent123456789",
    });
    assert.equal(badDest.ok, false);

    const second = await recordUsdcTip({
      toUserId: recipientId,
      videoId: "vid_tip_1",
      amountCents: 1000,
      chainFamily: "evm",
      chainId: 8453,
      toWallet: validEvmWallet,
      txRef: "0xabcdef1234567890abcdef1234567890abcdef12",
    });
    assert.equal(second.ok, true);
    assert.ok(
      buildTipExplorerUrl({ chainFamily: "evm", chainId: 8453, txRef: "0xabc" }).includes("basescan.org"),
    );

    const summary = await getTipSummary({ videoId: "vid_tip_1" });
    assert.equal(summary.totalCents, 1500);
    assert.equal(summary.count, 2);
  });
});

describe("Solana Mainnet browser RPC proxy & escrow info", () => {
  it("routes browser Solana connections through same-origin /api/solana/rpc and returns usdcMint in escrow info", () => {
    const prevWindow = globalThis.window;
    const prevNet = process.env.NEXT_PUBLIC_SOLANA_NETWORK;
    const prevTreasury = process.env.SOLANA_ESCROW_TREASURY;
    try {
      globalThis.window = { location: { origin: "https://ratemyvideo.xyz" } };
      assert.equal(
        browserSolanaRpcUrl("https://api.mainnet-beta.solana.com"),
        "https://ratemyvideo.xyz/api/solana/rpc",
      );

      delete globalThis.window;
      assert.equal(
        browserSolanaRpcUrl("https://api.mainnet-beta.solana.com"),
        "https://api.mainnet-beta.solana.com",
      );

      process.env.NEXT_PUBLIC_SOLANA_NETWORK = "mainnet-beta";
      process.env.SOLANA_ESCROW_TREASURY = "AhfHKkMaqAxjNFQet2LdNzEKqTegYA4Wf82iYRSsKiP6";
      const esc = buildDualChainUsdcEscrowInfo({ amountCents: 1000 });
      assert.equal(esc.solanaUsdc.configured, true);
      assert.equal(esc.solanaUsdc.network, "mainnet-beta");
      assert.equal(esc.solanaUsdc.usdcMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
      assert.equal(esc.solanaUsdc.treasuryAddress, "AhfHKkMaqAxjNFQet2LdNzEKqTegYA4Wf82iYRSsKiP6");
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevNet === undefined) delete process.env.NEXT_PUBLIC_SOLANA_NETWORK;
      else process.env.NEXT_PUBLIC_SOLANA_NETWORK = prevNet;
      if (prevTreasury === undefined) delete process.env.SOLANA_ESCROW_TREASURY;
      else process.env.SOLANA_ESCROW_TREASURY = prevTreasury;
    }
  });
});

describe("Comment pool upvotes", () => {
  it("toggles per-user upvotes idempotently and summarizes counts and viewer state", async () => {
    const db = getStore();
    const reviewId = "rev_vote_unit_1";
    db.reviews.push({
      id: reviewId,
      requestId: "req_vote_unit_1",
      reviewerUserId: "usr_author_1",
      body: "Tighten the opening 3 seconds with a sharper visual hook.",
      createdAt: new Date().toISOString(),
    });

    const first = await toggleReviewVote({ reviewId, userId: "usr_voter_a" });
    assert.equal(first.ok, true);
    assert.equal(first.upvoted, true);
    assert.equal(first.upvoteCount, 1);

    const second = await toggleReviewVote({ reviewId, userId: "usr_voter_b" });
    assert.equal(second.ok, true);
    assert.equal(second.upvoted, true);
    assert.equal(second.upvoteCount, 2);

    const summary = await getReviewVotesSummary([reviewId], "usr_voter_a");
    assert.equal(summary.counts.get(reviewId), 2);
    assert.equal(summary.viewerVoted.has(reviewId), true);

    // Toggling again removes the upvote cleanly
    const undo = await toggleReviewVote({ reviewId, userId: "usr_voter_a" });
    assert.equal(undo.ok, true);
    assert.equal(undo.upvoted, false);
    assert.equal(undo.upvoteCount, 1);

    const afterSummary = await getReviewVotesSummary([reviewId], "usr_voter_a");
    assert.equal(afterSummary.counts.get(reviewId), 1);
    assert.equal(afterSummary.viewerVoted.has(reviewId), false);
  });
});

describe("Comment Protocol 3-phase ZK rollup parity", () => {
  it("defaults server origin to canonical https://www.commentprotocol.com and validates Arweave URLs", () => {
    const prevApi = process.env.COMMENT_PROTOCOL_API_URL;
    const prevPub = process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL;
    try {
      delete process.env.COMMENT_PROTOCOL_API_URL;
      delete process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL;
      assert.equal(getCommentProtocolServerOrigin(), "https://www.commentprotocol.com");

      const txId = "a".repeat(43);
      assert.equal(safeArweaveUrl(txId, null), `https://arweave.net/${txId}`);
      assert.equal(safeArweaveUrl("bad", "https://evil.example/tx"), null);
      assert.equal(safeArweaveUrl("bad", "javascript:alert(1)"), null);
      assert.equal(isContentAddressedCommentId("f".repeat(64)), true);
      assert.equal(isContentAddressedCommentId("cmm_legacy_123"), false);
    } finally {
      if (prevApi === undefined) delete process.env.COMMENT_PROTOCOL_API_URL;
      else process.env.COMMENT_PROTOCOL_API_URL = prevApi;
      if (prevPub === undefined) delete process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL;
      else process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL = prevPub;
    }
  });

  it("signs canonical COMMENT_PROTOCOL_VOTE_V1 delegated votes and verifies Ed25519 + RFC-6962 Merkle proofs locally", async () => {
    const kp = Keypair.generate();
    const secretKeyBase64 = Buffer.from(kp.secretKey).toString("base64");
    const session = {
      ownerId: "did:privy:test_owner",
      sessionToken: "sess_tok_1",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      pubkey: kp.publicKey.toBase58(),
      secretKeyBase64,
    };

    // 1. Option 3 ZK-verifiable vote signing matches exact canonical payload
    const commentId = "b".repeat(64);
    const cidHash = "c".repeat(64);
    const signedVote = signWebVotePayload({
      session,
      commentId,
      commentCidHash: cidHash,
      value: 1,
      client: "ratemyvideo-web",
    });
    assert.equal(signedVote.schema, VOTE_SCHEMA);
    assert.equal(signedVote.voter, session.pubkey);
    assert.equal(signedVote.client, "ratemyvideo-web");
    assert.equal(VOTE_SIGNATURE_DOMAIN, "COMMENT_PROTOCOL_VOTE_V1");
    assert.equal(verifyVoteSignature(signedVote), true);

    // 2. Build & verify a real 2-leaf RFC-6962 Merkle tree (0x01 || leaf0 || leaf1)
    const leaf0Hex = "11".repeat(32);
    const leaf1Hex = "22".repeat(32);
    const combined = new Uint8Array(1 + 32 + 32);
    combined[0] = 0x01;
    combined.set(Buffer.from(leaf0Hex, "hex"), 1);
    combined.set(Buffer.from(leaf1Hex, "hex"), 33);
    const rootDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", combined));
    const rootHex = Buffer.from(rootDigest).toString("hex");

    assert.equal(await verifyMerkleProofLocally(leaf0Hex, 0, [leaf1Hex], rootHex), true);
    assert.equal(await verifyMerkleProofLocally(leaf1Hex, 1, [leaf0Hex], rootHex), true);
    assert.equal(await verifyMerkleProofLocally(leaf0Hex, 1, [leaf1Hex], rootHex), false);

    // 3. Full local comment verification (Ed25519 + RFC-6962 Merkle + Arweave DA)
    const unsigned = await buildUnsignedCommentAsync({
      author: session.pubkey,
      target: { type: "url", id: "https://ratemyvideo.xyz/videos/vid_test123" },
      body: "Strong 3-second hook; tighten the transition at 0:12.",
      client: "ratemyvideo-web",
    });
    const commentMsg = await buildSignatureMessageAsync(unsigned);
    const commentSig = signWebSessionMessage(session, commentMsg);

    const arweaveTxId = "Z".repeat(43);
    const verified = await verifyCommentLocally({
      id: "d".repeat(64),
      body: unsigned.body,
      authorWallet: session.pubkey,
      parentId: null,
      targetHash: unsigned.target_hash,
      signature: commentSig,
      nonce: unsigned.nonce,
      client: unsigned.client,
      signedCreatedAt: unsigned.created_at,
      createdAt: unsigned.created_at,
      merkleRoot: rootHex,
      leafHash: leaf0Hex,
      leafIndex: 0,
      merkleProof: [leaf1Hex],
      arweaveTxId,
      source: "api",
    });
    assert.equal(verified.status, "verified");
    assert.equal(verified.sigValid, true);
    assert.equal(verified.merkleValid, true);
    assert.equal(verified.contentAddressed, true);
    assert.ok(verified.summary.includes("Permanent Arweave DA"));

    // Tampered body must be caught immediately by local light-client verification
    const tampered = await verifyCommentLocally({
      id: "d".repeat(64),
      body: "TAMPERED BODY",
      authorWallet: session.pubkey,
      parentId: null,
      targetHash: unsigned.target_hash,
      signature: commentSig,
      nonce: unsigned.nonce,
      client: unsigned.client,
      signedCreatedAt: unsigned.created_at,
      createdAt: unsigned.created_at,
      merkleRoot: rootHex,
      leafHash: leaf0Hex,
      leafIndex: 0,
      merkleProof: [leaf1Hex],
    });
    assert.equal(tampered.status, "tampered");
    assert.equal(tampered.sigValid, false);
  });

  it("extracts arweaveTxId and forceIncludeTxSig in reviewAttestation proof extraction", () => {
    const ext = extractProofCommitment({
      commitTxSignature: "5SolCommitSig",
      arweaveTxId: "X".repeat(43),
      forceIncludeTxSig: "5ForceIncludeSig",
      cid: "bafy123",
    });
    assert.equal(ext.solanaTx, "5SolCommitSig");
    assert.equal(ext.arweaveTxId, "X".repeat(43));
    assert.equal(ext.forceIncludeTxSig, "5ForceIncludeSig");
  });
});

describe("Audit Waves 1 + 2 security, treasury & privacy regressions", () => {
  it("enforces EVM chainId config, canonical USDC allowlists, explorer URLs, and expanded program-ID blocking", () => {
    for (const [idStr, cfg] of Object.entries(EVM_CHAIN_CONFIG)) {
      assert.equal(cfg.chainId, Number(idStr));
    }
    assert.ok(
      buildTipExplorerUrl({ chainFamily: "evm", chainId: 1, txRef: "0xabc" }).includes("etherscan.io"),
    );
    assert.equal(isClaimableSolanaWallet("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"), false);
    assert.equal(isClaimableSolanaWallet("Vote111111111111111111111111111111111111111"), false);
    assert.equal(
      normalizeTxRef("0xAbCdEf1234567890abcdef1234567890abcdef1234567890abcdef1234567890", "evm"),
      "0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
    );

    const prevNet = process.env.NEXT_PUBLIC_SOLANA_NETWORK;
    try {
      process.env.NEXT_PUBLIC_SOLANA_NETWORK = "mainnet-beta";
      assert.equal(resolveCanonicalEvmUsdcConfig(84532).ok, false);
      assert.equal(resolveCanonicalSolanaUsdcMint("devnet").ok, false);
      const solMain = resolveCanonicalSolanaUsdcMint("mainnet-beta");
      assert.equal(solMain.ok, true);
      assert.equal(solMain.usdcMint, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
      const baseMain = resolveCanonicalEvmUsdcConfig(8453);
      assert.equal(baseMain.ok, true);
      assert.equal(baseMain.chainId, 8453);
    } finally {
      if (prevNet === undefined) delete process.env.NEXT_PUBLIC_SOLANA_NETWORK;
      else process.env.NEXT_PUBLIC_SOLANA_NETWORK = prevNet;
    }
  });

  it("blocks TOCTOU bounty amount swap, EVM case-replay, cascade-delete of funded videos, and settlement_partial re-ranking", async () => {
    const db = getStore();
    const creatorId = "usr_wave1_creator";
    const vidId = "vid_wave1_funded";
    const reqId = "req_wave1_funded";
    const btyId = "bty_wave1_funded";
    db.videos.push({
      id: vidId,
      userId: creatorId,
      user_id: creatorId,
      title: "Funded Cut",
      is_public: true,
      isPublic: true,
      visibility: "public",
      require_access_code: false,
      createdAt: new Date().toISOString(),
    });
    db.reviewRequests.push({
      id: reqId,
      videoId: vidId,
      video_id: vidId,
      userId: creatorId,
      user_id: creatorId,
      status: "open",
      reviewerTarget: 10,
      createdAt: new Date().toISOString(),
    });
    db.bounties.push({
      id: btyId,
      reviewRequestId: reqId,
      review_request_id: reqId,
      creatorUserId: creatorId,
      creator_user_id: creatorId,
      amountCents: 2500,
      amount_cents: 2500,
      status: "listed",
      asset: "USDC",
      chain_family: "evm",
      chain_id: 8453,
      createdAt: new Date().toISOString(),
    });

    // Wrong expectedAmountCents (TOCTOU swap) must fail
    const toctou = await fundBountyEscrow({
      reviewRequestId: reqId,
      creatorUserId: creatorId,
      bountyId: btyId,
      expectedAmountCents: 100,
      txRef: "0xAaBbCcDdEeFf00112233445566778899AaBbCcDdEeFf00112233445566778899",
      rail: "evm_usdc",
      metadata: { fromWallet: "0x1111111111111111111111111111111111111111", chainId: 8453 },
    });
    assert.equal(toctou.ok, false);

    // Exact match succeeds and records lowercase tx_ref in spentTxRefs
    const funded = await fundBountyEscrow({
      reviewRequestId: reqId,
      creatorUserId: creatorId,
      bountyId: btyId,
      expectedAmountCents: 2500,
      txRef: "0xAaBbCcDdEeFf00112233445566778899AaBbCcDdEeFf00112233445566778899",
      rail: "evm_usdc",
      metadata: { fromWallet: "0x1111111111111111111111111111111111111111", chainId: 8453 },
    });
    assert.equal(funded.ok, true);

    // Mixed-case EVM txRef replay must be detected as used
    assert.equal(
      await isTxRefUsed("0xaabbccddeeff00112233445566778899aabbccddeeff00112233445566778899"),
      true,
    );

    // Deleting a video with a funded bounty must be blocked with 409 Conflict
    const delRes = await deleteVideoForUser(vidId, creatorId);
    assert.equal(delRes.ok, false);
    assert.equal(delRes.status, 409);

    // Ranking edits must be blocked when bounty is settlement_partial
    const bty = db.bounties.find((b) => b.id === btyId);
    bty.status = "settlement_partial";
    const rankRes = await saveCreatorReviewRanking({
      requestId: reqId,
      creatorUserId: creatorId,
      orderedReviewIds: ["rev_any"],
    });
    assert.equal(rankRes.ok, false);
  });

  it("enforces privacy gates on open reviewer queue, earmarked codes, and strict Arweave URLs", async () => {
    const db = getStore();
    const creatorId = "usr_priv_owner_w1";
    const viewerId = "usr_priv_viewer_w1";
    const privVidId = "vid_priv_queue_w1";
    const privReqId = "req_priv_queue_w1";

    db.videos.push({
      id: privVidId,
      userId: creatorId,
      user_id: creatorId,
      title: "Secret Unreleased Cut",
      blobUrl: "https://youtu.be/dQw4w9WgXcQ",
      blob_url: "https://youtu.be/dQw4w9WgXcQ",
      is_public: false,
      isPublic: false,
      visibility: "private",
      require_access_code: true,
      requireAccessCode: true,
      createdAt: new Date().toISOString(),
    });
    db.reviewRequests.push({
      id: privReqId,
      videoId: privVidId,
      video_id: privVidId,
      userId: creatorId,
      user_id: creatorId,
      status: "open",
      reviewerTarget: 5,
      createdAt: new Date().toISOString(),
    });

    // Private/code-gated video must NEVER leak into open reviewer queue
    const openList = await listOpenReviewRequestsForReviewer(viewerId, 100);
    assert.equal(
      openList.some((r) => r.id === privReqId || r.video_id === privVidId),
      false,
    );

    // Recipient-earmarked access code must reject unauthenticated callers (401)
    const minted = await createVideoAccessCodes({
      videoId: privVidId,
      creatorUserId: creatorId,
      count: 1,
      recipientUserId: viewerId,
    });
    assert.equal(minted.ok, true);
    const anonRedeem = await redeemVideoAccessCode({
      videoId: privVidId,
      code: minted.codes[0].code,
      userId: "",
    });
    assert.equal(anonRedeem.ok, false);
    assert.equal(anonRedeem.status, 401);

    // Strict Arweave URL validation blocks subpaths, query strings, and credentials
    const validId = "B".repeat(43);
    assert.equal(safeArweaveUrl("", `https://arweave.net/${validId}`), `https://arweave.net/${validId}`);
    assert.equal(safeArweaveUrl("", `https://arweave.net/${validId}/phish.html`), null);
    assert.equal(safeArweaveUrl("", `https://arweave.net/${validId}?x=1`), null);
    assert.equal(safeArweaveUrl("", `https://user:pass@arweave.net/${validId}`), null);
  });
});

describe("Audit Waves 3 + 4 SSRF, session isolation, weighted N=4 curve & revocation regressions", () => {
  it("blocks hex-mapped IPv6, fe80::/10, NAT64, multicast, protocol-relative URLs, and non-session token types", () => {
    assert.equal(isPrivateOrReservedIp("::ffff:7f00:1"), true);
    assert.equal(isPrivateOrReservedIp("[::ffff:127.0.0.1]"), true);
    assert.equal(isPrivateOrReservedIp("fe90::1"), true);
    assert.equal(isPrivateOrReservedIp("64:ff9b::127.0.0.1"), true);
    assert.equal(isPrivateOrReservedIp("ff02::1"), true);
    assert.equal(isPrivateOrReservedIp("8.8.8.8"), false);

    assert.equal(resolvePanoramaAssetUrl("//evil.example/track.mp4"), "");

    // Non-session typed tokens (e.g. private video unlock) must never pass verifySessionToken for session type
    const unlockTok = signPrivateVideoUnlockToken("vid_abc", "vac_999");
    assert.equal(
      verifySessionToken(unlockTok, { expectedType: SESSION_TOKEN_TYPE, allowUntyped: true }),
      null
    );
    const validSessTok = signSessionToken({ userId: "usr_sess_1", type: SESSION_TOKEN_TYPE });
    assert.equal(
      verifySessionToken(validSessTok, { expectedType: SESSION_TOKEN_TYPE, allowUntyped: true })?.userId,
      "usr_sess_1"
    );
  });

  it("produces strictly decreasing weights for N=4 weighted split and revokes redeemed access grants", async () => {
    const w4 = computeRankWeights(4, "weighted");
    assert.equal(w4.length, 4);
    assert.ok(w4[0] > w4[1] && w4[1] > w4[2] && w4[2] > w4[3]);
    const shares4 = distributeEscrowCents(10_000, 4, "weighted");
    assert.equal(shares4.reduce((a, b) => a + b, 0), 10_000);
    assert.ok(shares4[0] > shares4[1] && shares4[1] > shares4[2] && shares4[2] > shares4[3]);

    // Redeemed access code can be revoked and removes the user's persistent grant
    const db = getStore();
    const creatorId = "usr_revoke_creator_w3";
    const viewerId = "usr_revoke_viewer_w3";
    const vidId = "vid_revoke_w3";
    db.videos.push({
      id: vidId,
      userId: creatorId,
      user_id: creatorId,
      title: "Revokable Cut",
      is_public: false,
      isPublic: false,
      visibility: "private",
      require_access_code: true,
      createdAt: new Date().toISOString(),
    });
    const batch = await createVideoAccessCodes({
      videoId: vidId,
      creatorUserId: creatorId,
      count: 1,
    });
    assert.equal(batch.ok, true);
    const codeObj = batch.codes[0];
    const redeemed = await redeemVideoAccessCode({
      videoId: vidId,
      code: codeObj.code,
      userId: viewerId,
    });
    assert.equal(redeemed.ok, true);
    assert.equal(await hasUserVideoAccessGrant({ videoId: vidId, userId: viewerId }), true);

    const rev = await revokeVideoAccessCode({
      videoId: vidId,
      codeId: codeObj.id,
      creatorUserId: creatorId,
    });
    assert.equal(rev.ok, true);
    assert.equal(await hasUserVideoAccessGrant({ videoId: vidId, userId: viewerId }), false);
  });

  it("isolates guest-email commenters from Privy accounts and lets guests post without leaking email", async () => {
    const { user: privyUser } = await ensureUser({
      privyUserId: "did:privy:real-creator-1",
      email: "guesttest@example.com",
    });
    const { user: guest1 } = await ensureGuestEmailCommenter("GuestTest@Example.com ");
    const { user: guest2 } = await ensureGuestEmailCommenter("guesttest@example.com");

    assert.equal(guest1.id, guest2.id);
    assert.notEqual(guest1.id, privyUser.id);
    assert.ok(String(guest1.privyUserId || guest1.privy_user_id).startsWith("guest:"));

    const db = getStore();
    const vidId = "vid_guest_portal_1";
    const reqId = "req_guest_portal_1";
    db.videos.push({
      id: vidId,
      userId: privyUser.id,
      user_id: privyUser.id,
      title: "Muse Demo",
      is_public: true,
      isPublic: true,
      visibility: "public",
      createdAt: new Date().toISOString(),
    });
    db.reviewRequests.push({
      id: reqId,
      videoId: vidId,
      video_id: vidId,
      userId: privyUser.id,
      user_id: privyUser.id,
      status: "open",
      reviewerTarget: 10,
      reviewer_target: 10,
      createdAt: new Date().toISOString(),
    });

    const posted = await submitReview({
      requestId: reqId,
      reviewerUserId: guest1.id,
      body: "The opening visual hook is super memorable, tighten the product demo at 0:15.",
      keepWatching: "yes",
    });
    assert.equal(posted.ok, true);

    const publicRevs = await listPublicReviewsForRequest(reqId);
    assert.equal(publicRevs.length, 1);
    assert.ok(!JSON.stringify(publicRevs[0]).toLowerCase().includes("guesttest@example.com"));
  });

  it("syncs Comment Protocol usernames without overwriting custom Creator names and rejects email display names", async () => {
    assert.equal(sanitizeDisplayName("alice@example.com"), "");
    assert.equal(sanitizeDisplayName("  Muse   Charm \n"), "Muse Charm");
    assert.equal(publicReviewerHandle("usr_123456", "", "alice@example.com"), "reviewer_123456");
    assert.equal(publicReviewerHandle("usr_123456", "", "@cp_alice"), "@cp_alice");

    const { user: commenter } = await ensureUser({ privyUserId: "did:privy:sync-commenter-1" });
    await syncProtocolUsernameIfUnset(commenter.id, "@cp_commenter");
    assert.equal(commenter.display_name, "@cp_commenter");

    // Setting a custom Creator name must not be overwritten by later protocol sync
    await updateUserDisplayName(commenter.id, "Muse Charm");
    await syncProtocolUsernameIfUnset(commenter.id, "@other_handle");
    assert.equal(commenter.display_name, "Muse Charm");

    // Guest commenter optional display name appears in public reviews without leaking email
    const { user: namedGuest } = await ensureGuestEmailCommenter("named@example.com", "VinylEar");
    assert.equal(namedGuest.display_name, "VinylEar");
  });
});
