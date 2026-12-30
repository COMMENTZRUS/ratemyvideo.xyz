import { describe, it } from "node:test";
import assert from "node:assert/strict";
import bs58 from "bs58";
import { ComputeBudgetProgram, Keypair } from "@solana/web3.js";

import {
  getPublicSolanaRpcUrl,
  hasRpcApiKey,
  isHeliusRpcUrl,
  redactRpcApiKey,
} from "../lib/solana/config.js";
import {
  MAX_PRIORITY_FEE_MICRO_LAMPORTS,
  SOL_PAYOUT_COMPUTE_UNIT_LIMIT,
  SPL_USDC_PAYOUT_COMPUTE_UNIT_LIMIT,
  buildPayoutComputeBudgetInstructions,
  getDynamicPriorityFeeMicroLamports,
} from "../lib/solana/transfers.js";
import {
  MAINNET_USDC_MINT,
  extractHeliusMemoHints,
  parseHeliusTreasuryTransfers,
  reconcileHeliusWebhookPayload,
  verifyHeliusWebhookAuth,
} from "../lib/solana/heliusWebhook.js";
import { browserSolanaRpcUrl, deriveAssociatedTokenAddress } from "../lib/usdc/escrowClient.js";
import { getStore } from "../lib/db/memoryStore.js";
import { createId } from "../lib/db/memoryStore.js";
import { ensureUser } from "../lib/db/repositories.js";

const MEMO_V2_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

describe("Helius RPC config hygiene & API-key redaction", () => {
  it("redacts ?api-key= and &api-key= in URLs, strings, and Error objects", () => {
    const raw =
      "fetch failed for https://mainnet.helius-rpc.com/?api-key=super-secret-123&commitment=confirmed";
    const redacted = redactRpcApiKey(raw);
    assert.ok(!redacted.includes("super-secret-123"));
    assert.ok(redacted.includes("api-key=[REDACTED]"));
    assert.ok(redacted.includes("commitment=confirmed"));

    const errRedacted = redactRpcApiKey(
      new Error("POST https://mainnet.helius-rpc.com/?foo=1&api-key=abc_999 failed"),
    );
    assert.ok(!errRedacted.includes("abc_999"));
    assert.ok(errRedacted.includes("api-key=[REDACTED]"));

    const encoded = redactRpcApiKey("url=https%3A%2F%2Fmainnet.helius-rpc.com%2F%3Fapi-key%3Dtopsecret");
    assert.ok(!encoded.includes("topsecret"));
    assert.ok(encoded.includes("api-key%3D[REDACTED]"));
  });

  it("detects Helius hosts and embedded api-key params", () => {
    assert.equal(isHeliusRpcUrl("https://mainnet.helius-rpc.com/?api-key=abc"), true);
    assert.equal(isHeliusRpcUrl("https://rpc.helius.xyz/?api-key=abc"), true);
    assert.equal(isHeliusRpcUrl("https://api.mainnet-beta.solana.com"), false);
    assert.equal(hasRpcApiKey("https://mainnet.helius-rpc.com/?api-key=abc"), true);
    assert.equal(hasRpcApiKey("https://api.mainnet-beta.solana.com"), false);
  });

  it("never emits a NEXT_PUBLIC_SOLANA_RPC_URL containing ?api-key= from getPublicSolanaRpcUrl or browserSolanaRpcUrl", () => {
    const prevPub = process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
    const prevNet = process.env.NEXT_PUBLIC_SOLANA_NETWORK;
    try {
      process.env.NEXT_PUBLIC_SOLANA_NETWORK = "mainnet-beta";
      process.env.NEXT_PUBLIC_SOLANA_RPC_URL = "https://mainnet.helius-rpc.com/?api-key=leaked-key";
      const pubUrl = getPublicSolanaRpcUrl();
      assert.equal(pubUrl, "https://api.mainnet-beta.solana.com");
      assert.ok(!pubUrl.includes("leaked-key"));

      const clientFallback = browserSolanaRpcUrl("https://mainnet.helius-rpc.com/?api-key=leaked-key");
      assert.equal(clientFallback, "https://api.mainnet-beta.solana.com");
      assert.ok(!clientFallback.includes("leaked-key"));
    } finally {
      if (prevPub === undefined) delete process.env.NEXT_PUBLIC_SOLANA_RPC_URL;
      else process.env.NEXT_PUBLIC_SOLANA_RPC_URL = prevPub;
      if (prevNet === undefined) delete process.env.NEXT_PUBLIC_SOLANA_NETWORK;
      else process.env.NEXT_PUBLIC_SOLANA_NETWORK = prevNet;
    }
  });
});

describe("Helius dynamic priority fee estimation & ComputeBudget instructions", () => {
  it("calls getPriorityFeeEstimate with recommended: true (not mutually exclusive priorityLevel) on mainnet Helius RPC", async () => {
    const k1 = Keypair.generate().publicKey;
    const k2 = Keypair.generate().publicKey;
    let capturedUrl = "";
    let capturedBody = null;

    const fee = await getDynamicPriorityFeeMicroLamports([k1, k2, k1.toBase58()], {
      rpcUrl: "https://mainnet.helius-rpc.com/?api-key=test-key-123",
      network: "mainnet-beta",
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedBody = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            jsonrpc: "2.0",
            id: "1",
            result: { priorityFeeEstimate: 12345.4 },
          }),
        };
      },
    });

    assert.equal(fee, 12346);
    assert.ok(capturedUrl.startsWith("https://mainnet.helius-rpc.com/"));
    assert.equal(capturedBody.method, "getPriorityFeeEstimate");
    assert.deepEqual(capturedBody.params[0].accountKeys, [k1.toBase58(), k2.toBase58()]);
    assert.deepEqual(capturedBody.params[0].options, {
      recommended: true,
    });
  });

  it("caps excessive Helius estimates at MAX_PRIORITY_FEE_MICRO_LAMPORTS (200,000)", async () => {
    const fee = await getDynamicPriorityFeeMicroLamports([Keypair.generate().publicKey], {
      rpcUrl: "https://mainnet.helius-rpc.com/?api-key=test-key-cap",
      network: "mainnet-beta",
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          jsonrpc: "2.0",
          result: { priorityFeeEstimate: 9_500_000 },
        }),
      }),
    });
    assert.equal(fee, MAX_PRIORITY_FEE_MICRO_LAMPORTS);
    assert.equal(fee, 200_000);
  });

  it("falls back to 0 without network calls on non-Helius RPCs and on devnet", async () => {
    let called = 0;
    const countingFetch = async () => {
      called += 1;
      return { ok: true, status: 200, json: async () => ({ result: { priorityFeeEstimate: 5000 } }) };
    };

    const nonHelius = await getDynamicPriorityFeeMicroLamports([Keypair.generate().publicKey], {
      rpcUrl: "https://api.mainnet-beta.solana.com",
      network: "mainnet-beta",
      fetchImpl: countingFetch,
    });
    assert.equal(nonHelius, 0);

    const devnet = await getDynamicPriorityFeeMicroLamports([Keypair.generate().publicKey], {
      rpcUrl: "https://devnet.helius-rpc.com/?api-key=test-devnet",
      network: "devnet",
      fetchImpl: countingFetch,
    });
    assert.equal(devnet, 0);
    assert.equal(called, 0);
  });

  it("falls back to 0 cleanly on RPC errors and redacts ?api-key= in warnings", async () => {
    const warnings = [];
    const origWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(" "));
    try {
      const errFee = await getDynamicPriorityFeeMicroLamports([Keypair.generate().publicKey], {
        rpcUrl: "https://mainnet.helius-rpc.com/?api-key=secret-warn-token",
        network: "mainnet-beta",
        fetchImpl: async () => {
          throw new Error("connect ETIMEDOUT https://mainnet.helius-rpc.com/?api-key=secret-warn-token");
        },
      });
      assert.equal(errFee, 0);
      assert.ok(warnings.length > 0);
      assert.ok(warnings.every((w) => !w.includes("secret-warn-token")));
      assert.ok(warnings.some((w) => w.includes("[REDACTED]")));
    } finally {
      console.warn = origWarn;
    }
  });

  it("builds ComputeBudget setComputeUnitLimit + setComputeUnitPrice instructions", () => {
    const ixs = buildPayoutComputeBudgetInstructions({
      computeUnitLimit: SPL_USDC_PAYOUT_COMPUTE_UNIT_LIMIT,
      microLamports: 42_000,
    });
    assert.equal(ixs.length, 2);
    assert.equal(ixs[0].programId.toBase58(), ComputeBudgetProgram.programId.toBase58());
    assert.equal(ixs[1].programId.toBase58(), ComputeBudgetProgram.programId.toBase58());
    // Discriminator 2 = SetComputeUnitLimit (u32 LE), Discriminator 3 = SetComputeUnitPrice (u64 LE)
    assert.equal(ixs[0].data[0], 2);
    assert.equal(Buffer.from(ixs[0].data).readUInt32LE(1), SPL_USDC_PAYOUT_COMPUTE_UNIT_LIMIT);
    assert.equal(ixs[1].data[0], 3);
    assert.equal(Buffer.from(ixs[1].data).readBigUInt64LE(1), 42_000n);

    const solIxs = buildPayoutComputeBudgetInstructions({
      computeUnitLimit: SOL_PAYOUT_COMPUTE_UNIT_LIMIT,
      microLamports: 999_999_999,
    });
    assert.equal(Buffer.from(solIxs[0].data).readUInt32LE(1), SOL_PAYOUT_COMPUTE_UNIT_LIMIT);
    assert.equal(Buffer.from(solIxs[1].data).readBigUInt64LE(1), BigInt(MAX_PRIORITY_FEE_MICRO_LAMPORTS));
  });
});

describe("Helius webhook authentication & idempotent escrow reconciliation", () => {
  it("fails closed when HELIUS_WEBHOOK_SECRET is unset and verifies Bearer token in constant time", () => {
    const prev = process.env.HELIUS_WEBHOOK_SECRET;
    try {
      delete process.env.HELIUS_WEBHOOK_SECRET;
      assert.equal(verifyHeliusWebhookAuth("Bearer anything"), false);
      assert.equal(verifyHeliusWebhookAuth("Bearer "), false);
      assert.equal(verifyHeliusWebhookAuth(null, ""), false);

      const secret = "whsec_test_9c8f2b1a4e7d6c5b3a2f1e0d9c8b7a6f";
      assert.equal(verifyHeliusWebhookAuth(`Bearer ${secret}`, secret), true);
      assert.equal(verifyHeliusWebhookAuth(`Bearer ${secret}x`, secret), false);
      assert.equal(verifyHeliusWebhookAuth(`Basic ${secret}`, secret), false);
      assert.equal(verifyHeliusWebhookAuth(secret, secret), false);
      assert.equal(verifyHeliusWebhookAuth("", secret), false);
    } finally {
      if (prev === undefined) delete process.env.HELIUS_WEBHOOK_SECRET;
      else process.env.HELIUS_WEBHOOK_SECRET = prev;
    }
  });

  it("extracts base58 Memo instructions and parses USDC + SOL transfers to treasury", () => {
    const treasury = Keypair.generate().publicKey.toBase58();
    const sender = Keypair.generate().publicKey.toBase58();
    const other = Keypair.generate().publicKey.toBase58();
    const treasuryAta = deriveAssociatedTokenAddress(treasury, MAINNET_USDC_MINT).toBase58();
    const sig1 = bs58.encode(Buffer.alloc(64, 7));
    const sig2 = bs58.encode(Buffer.alloc(64, 8));
    const failedSig = bs58.encode(Buffer.alloc(64, 9));

    const encodedMemo = bs58.encode(Buffer.from("rmv:bty_memoMatch01", "utf8"));
    const hints = extractHeliusMemoHints({
      instructions: [{ programId: MEMO_V2_PROGRAM_ID, data: encodedMemo }],
    });
    assert.equal(hints.bountyIdHint, "bty_memoMatch01");

    const parsed = parseHeliusTreasuryTransfers(
      [
        {
          signature: sig1,
          transactionError: null,
          instructions: [{ programId: MEMO_V2_PROGRAM_ID, data: encodedMemo }],
          tokenTransfers: [
            {
              mint: MAINNET_USDC_MINT,
              fromUserAccount: sender,
              toTokenAccount: treasuryAta,
              rawTokenAmount: { tokenAmount: "25000000", decimals: 6 },
            },
            // Non-USDC mint should be ignored
            {
              mint: Keypair.generate().publicKey.toBase58(),
              fromUserAccount: sender,
              toUserAccount: treasury,
              tokenAmount: 999,
            },
          ],
        },
        {
          signature: sig2,
          transactionError: null,
          nativeTransfers: [
            { fromUserAccount: sender, toUserAccount: treasury, amount: 10_000_000 },
            { fromUserAccount: sender, toUserAccount: other, amount: 5_000_000 },
          ],
        },
        {
          signature: failedSig,
          transactionError: { InstructionError: [0, "Custom"] },
          nativeTransfers: [{ fromUserAccount: sender, toUserAccount: treasury, amount: 10_000_000 }],
        },
      ],
      { treasuryAddress: treasury, usdcMint: MAINNET_USDC_MINT, network: "mainnet-beta" },
    );

    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].asset, "USDC");
    assert.equal(parsed[0].amountMicroUsdc, 25_000_000n);
    assert.equal(parsed[0].bountyIdHint, "bty_memoMatch01");
    assert.equal(parsed[1].asset, "SOL");
    assert.equal(parsed[1].lamports, 10_000_000);
  });

  it("reconciles SPL USDC and SOL bounties idempotently by tx signature", async () => {
    const treasury = Keypair.generate().publicKey.toBase58();
    const senderWallet = Keypair.generate().publicKey.toBase58();
    const { user: creator } = await ensureUser({
      privyUserId: `did:privy:helius_test_${Date.now()}`,
      email: "helius_creator@example.com",
      wallet: senderWallet,
    });

    const db = getStore();
    const videoId = createId("vid");
    const reqUsdcId = createId("req");
    const btyUsdcId = createId("bty");
    const reqSolId = createId("req");
    const btySolId = createId("bty");

    db.videos.push({ id: videoId, userId: creator.id, user_id: creator.id, title: "Helius test" });
    db.reviewRequests.push(
      { id: reqUsdcId, videoId, video_id: videoId, userId: creator.id, user_id: creator.id, status: "open" },
      { id: reqSolId, videoId, video_id: videoId, userId: creator.id, user_id: creator.id, status: "open" },
    );
    db.bounties.push(
      {
        id: btyUsdcId,
        review_request_id: reqUsdcId,
        creator_user_id: creator.id,
        amount_cents: 1000, // $10.00 = 10,000,000 micro-USDC
        status: "listed",
        asset: "USDC",
        chain_family: "solana",
        network: "mainnet-beta",
      },
      {
        id: btySolId,
        review_request_id: reqSolId,
        creator_user_id: creator.id,
        amount_cents: 1000, // 10,000,000 lamports at default 10,000 lamports/cent
        status: "listed",
        asset: "SOL",
        chain_family: "solana",
        network: "mainnet-beta",
      },
    );

    const usdcSig = bs58.encode(Buffer.alloc(64, 11));
    const solSig = bs58.encode(Buffer.alloc(64, 12));
    let usdcVerifyCalls = 0;
    let solVerifyCalls = 0;

    const payload = [
      {
        signature: usdcSig,
        transactionError: null,
        memo: `rmv:${btyUsdcId}`,
        tokenTransfers: [
          {
            mint: MAINNET_USDC_MINT,
            fromUserAccount: senderWallet,
            toUserAccount: treasury,
            rawTokenAmount: { tokenAmount: "10000000", decimals: 6 },
          },
        ],
      },
      {
        signature: solSig,
        transactionError: null,
        nativeTransfers: [
          {
            fromUserAccount: senderWallet,
            toUserAccount: treasury,
            amount: 10_000_000,
          },
        ],
      },
    ];

    const opts = {
      treasuryAddress: treasury,
      network: "mainnet-beta",
      usdcMint: MAINNET_USDC_MINT,
      verifyUsdcTx: async ({ signature, fromWallet, minMicroUsdc }) => {
        usdcVerifyCalls += 1;
        assert.equal(minMicroUsdc, 10_000_000n);
        return {
          ok: true,
          signature,
          fromWallet,
          microUsdc: "10000000",
          mintAddress: MAINNET_USDC_MINT,
          network: "mainnet-beta",
        };
      },
      verifySolTx: async ({ signature, minLamports }) => {
        solVerifyCalls += 1;
        assert.equal(minLamports, 10_000_000);
        return { ok: true, signature, lamports: 10_000_000 };
      },
    };

    const first = await reconcileHeliusWebhookPayload(payload, opts);
    assert.equal(first.ok, true);
    assert.equal(first.reconciled, 2);
    assert.equal(first.alreadyReconciled, 0);
    assert.equal(usdcVerifyCalls, 1);
    assert.equal(solVerifyCalls, 1);

    const fundedUsdc = db.bounties.find((b) => b.id === btyUsdcId);
    const fundedSol = db.bounties.find((b) => b.id === btySolId);
    assert.equal(fundedUsdc.status, "funded");
    assert.equal(fundedSol.status, "funded");

    // Duplicate delivery of exact same webhook payload must be 100% idempotent
    const second = await reconcileHeliusWebhookPayload(payload, opts);
    assert.equal(second.ok, true);
    assert.equal(second.reconciled, 0);
    assert.equal(second.alreadyReconciled, 2);
    assert.equal(usdcVerifyCalls, 1);
    assert.equal(solVerifyCalls, 1);
  });

  it("leaves bounty listed and redacts api-key when on-chain verification fails", async () => {
    const treasury = Keypair.generate().publicKey.toBase58();
    const senderWallet = Keypair.generate().publicKey.toBase58();
    const { user: creator } = await ensureUser({
      privyUserId: `did:privy:helius_fail_${Date.now()}`,
      wallet: senderWallet,
    });

    const db = getStore();
    const videoId = createId("vid");
    const reqId = createId("req");
    const btyId = createId("bty");
    db.videos.push({ id: videoId, userId: creator.id, user_id: creator.id, title: "Fail test" });
    db.reviewRequests.push({ id: reqId, videoId, video_id: videoId, userId: creator.id, user_id: creator.id, status: "open" });
    db.bounties.push({
      id: btyId,
      review_request_id: reqId,
      creator_user_id: creator.id,
      amount_cents: 1000,
      status: "listed",
      asset: "USDC",
      chain_family: "solana",
      network: "mainnet-beta",
    });

    const badSig = bs58.encode(Buffer.alloc(64, 15));
    const res = await reconcileHeliusWebhookPayload(
      [
        {
          signature: badSig,
          transactionError: null,
          memo: `rmv:${btyId}`,
          tokenTransfers: [
            {
              mint: MAINNET_USDC_MINT,
              fromUserAccount: senderWallet,
              toUserAccount: treasury,
              rawTokenAmount: { tokenAmount: "10000000", decimals: 6 },
            },
          ],
        },
      ],
      {
        treasuryAddress: treasury,
        network: "mainnet-beta",
        usdcMint: MAINNET_USDC_MINT,
        verifyUsdcTx: async () => ({
          ok: false,
          error: "RPC error https://mainnet.helius-rpc.com/?api-key=leaked-verify-key",
        }),
      },
    );

    assert.equal(res.reconciled, 0);
    assert.equal(res.skipped, 1);
    assert.equal(res.results[0].status, "verification_failed");
    assert.ok(!res.results[0].error.includes("leaked-verify-key"));
    assert.ok(res.results[0].error.includes("[REDACTED]"));
    assert.equal(db.bounties.find((b) => b.id === btyId).status, "listed");
  });
});
