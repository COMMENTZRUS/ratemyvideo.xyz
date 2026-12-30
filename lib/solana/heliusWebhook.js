import { createHash, timingSafeEqual } from "node:crypto";
import bs58 from "bs58";
import {
  centsToLamports,
  getEscrowTreasuryAddress,
  getHeliusWebhookSecret,
  getSolanaNetwork,
  parsePublicKey,
  redactRpcApiKey,
} from "./config.js";
import { verifyEscrowFundingTx } from "./transfers.js";
import {
  centsToMicroUsdc,
  deriveAssociatedTokenAddress,
  normalizeTxRef,
  resolveCanonicalSolanaUsdcMint,
  verifySolanaUsdcFundingTx,
} from "../usdc/escrow.js";
import {
  findPendingSolanaBountyForFunding,
  fundBountyEscrow,
  isTxRefUsed,
} from "../db/settlementRepositories.js";

export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const MAX_WEBHOOK_TRANSFERS = 25;

function isTransientErrorText(msg) {
  return /(timeout|timed out|etimedout|econnreset|econnrefused|enotfound|429|502|503|504|temporarily unavailable|not confirmed yet|rpc error|connection)/i.test(
    String(msg || ""),
  );
}

const MEMO_PROGRAM_IDS = new Set([
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
]);

function sha256Buffer(value) {
  return createHash("sha256").update(String(value), "utf8").digest();
}

/**
 * Constant-time bearer check against `Authorization: Bearer ${HELIUS_WEBHOOK_SECRET}`.
 * Always fails closed when the secret is unset or empty.
 */
export function verifyHeliusWebhookAuth(authorizationHeader, secret = getHeliusWebhookSecret()) {
  const cleanSecret = String(secret || "").trim();
  if (!cleanSecret) return false;
  const presented = String(authorizationHeader || "").trim();
  if (!presented) return false;
  const expected = `Bearer ${cleanSecret}`;
  return timingSafeEqual(sha256Buffer(presented), sha256Buffer(expected));
}

function decodeMemoData(rawData) {
  const str = String(rawData || "").trim();
  if (!str) return "";
  // If already readable containing a bounty/request id or colon prefix, keep as-is
  if (/\b(?:bty|req)_[A-Za-z0-9_-]{4,64}\b/.test(str)) {
    return str;
  }
  try {
    const decoded = Buffer.from(bs58.decode(str)).toString("utf8").trim();
    if (decoded && !decoded.includes("\uFFFD")) {
      return decoded;
    }
  } catch {
    // Not base58 — treat as plain UTF-8 memo text
  }
  return str;
}

/** Extract memo text and any embedded `bty_...` / `req_...` hints from a Helius enhanced tx. */
export function extractHeliusMemoHints(tx) {
  const parts = [];
  if (typeof tx?.memo === "string" && tx.memo.trim()) {
    parts.push(tx.memo.trim());
  }

  const collectInstructions = (list) => {
    for (const ix of Array.isArray(list) ? list : []) {
      if (!ix || typeof ix !== "object") continue;
      if (MEMO_PROGRAM_IDS.has(String(ix.programId || "").trim())) {
        if (typeof ix.parsed === "string" && ix.parsed.trim()) {
          parts.push(ix.parsed.trim());
        } else if (typeof ix.data === "string" && ix.data.trim()) {
          const decoded = decodeMemoData(ix.data);
          if (decoded) parts.push(decoded);
        }
      }
      if (Array.isArray(ix.innerInstructions)) {
        collectInstructions(ix.innerInstructions);
      }
    }
  };
  collectInstructions(tx?.instructions);

  if (typeof tx?.description === "string" && tx.description.trim()) {
    const descMatch = tx.description.match(/\b(?:bty|req)_[A-Za-z0-9_-]{4,64}\b/g);
    if (descMatch) parts.push(...descMatch);
  }

  const combined = parts.join(" ").trim();
  const bountyMatch = combined.match(/\b(bty_[A-Za-z0-9_-]{4,64})\b/);
  const reqMatch = combined.match(/\b(req_[A-Za-z0-9_-]{4,64})\b/);
  return {
    memo: combined.slice(0, 256),
    bountyIdHint: bountyMatch ? bountyMatch[1] : "",
    reviewRequestIdHint: reqMatch ? reqMatch[1] : "",
  };
}

function parseHeliusTokenMicroAmount(transfer) {
  const rawStr = transfer?.rawTokenAmount?.tokenAmount;
  if (rawStr !== undefined && rawStr !== null && /^\d+$/.test(String(rawStr).trim())) {
    try {
      return BigInt(String(rawStr).trim());
    } catch {
      // fall through
    }
  }
  const uiAmount = Number(transfer?.tokenAmount);
  if (!Number.isFinite(uiAmount) || uiAmount <= 0) return 0n;
  return BigInt(Math.round(uiAmount * 1_000_000));
}

/**
 * Parse confirmed incoming SPL USDC and native SOL transfers to `treasuryAddress`
 * from a Helius Enhanced Transactions webhook payload (array or single transaction).
 */
export function parseHeliusTreasuryTransfers(
  payload,
  {
    treasuryAddress = getEscrowTreasuryAddress(),
    usdcMint = "",
    network = getSolanaNetwork(),
  } = {},
) {
  const treasuryPk = parsePublicKey(treasuryAddress);
  if (!treasuryPk) return [];
  const treasuryStr = treasuryPk.toBase58();

  const canonical = resolveCanonicalSolanaUsdcMint(network);
  const resolvedMint =
    String(usdcMint || "").trim() ||
    (canonical.ok ? canonical.usdcMint : MAINNET_USDC_MINT);

  let treasuryUsdcAtaStr = "";
  try {
    treasuryUsdcAtaStr = deriveAssociatedTokenAddress(treasuryPk, resolvedMint).toBase58();
  } catch {
    treasuryUsdcAtaStr = "";
  }

  const events = Array.isArray(payload) ? payload : payload && typeof payload === "object" ? [payload] : [];
  const out = [];

  for (const tx of events) {
    if (!tx || typeof tx !== "object") continue;
    if (tx.transactionError !== null && tx.transactionError !== undefined) continue;
    const signature = normalizeTxRef(tx.signature, "solana");
    if (!signature || signature.length < 32) continue;

    const { memo, bountyIdHint, reviewRequestIdHint } = extractHeliusMemoHints(tx);

    // 1. Aggregate SPL USDC transfers sent to treasury (by owner or treasury USDC ATA)
    const usdcBySender = new Map();
    for (const t of Array.isArray(tx.tokenTransfers) ? tx.tokenTransfers : []) {
      if (!t || typeof t !== "object") continue;
      const mint = String(t.mint || "").trim();
      if (mint !== resolvedMint) continue;
      const toOwner = String(t.toUserAccount || "").trim();
      const toTokenAcc = String(t.toTokenAccount || "").trim();
      const hitsTreasury =
        toOwner === treasuryStr || (Boolean(treasuryUsdcAtaStr) && toTokenAcc === treasuryUsdcAtaStr);
      if (!hitsTreasury) continue;
      const fromWallet = String(t.fromUserAccount || tx.feePayer || "").trim();
      if (!parsePublicKey(fromWallet) || fromWallet === treasuryStr) continue;
      const micro = parseHeliusTokenMicroAmount(t);
      if (micro <= 0n) continue;
      usdcBySender.set(fromWallet, (usdcBySender.get(fromWallet) || 0n) + micro);
    }

    for (const [fromWallet, amountMicroUsdc] of usdcBySender.entries()) {
      out.push({
        signature,
        asset: "USDC",
        mint: resolvedMint,
        fromWallet,
        amountMicroUsdc,
        lamports: 0,
        memo,
        bountyIdHint,
        reviewRequestIdHint,
      });
    }

    // 2. Aggregate native SOL transfers sent to treasury
    const solBySender = new Map();
    for (const t of Array.isArray(tx.nativeTransfers) ? tx.nativeTransfers : []) {
      if (!t || typeof t !== "object") continue;
      const toOwner = String(t.toUserAccount || "").trim();
      if (toOwner !== treasuryStr) continue;
      const fromWallet = String(t.fromUserAccount || "").trim();
      if (!parsePublicKey(fromWallet) || fromWallet === treasuryStr) continue;
      const lamports = Math.floor(Number(t.amount || 0));
      if (!Number.isFinite(lamports) || lamports <= 0) continue;
      solBySender.set(fromWallet, (solBySender.get(fromWallet) || 0) + lamports);
    }

    for (const [fromWallet, lamports] of solBySender.entries()) {
      out.push({
        signature,
        asset: "SOL",
        mint: "",
        fromWallet,
        amountMicroUsdc: 0n,
        lamports,
        memo,
        bountyIdHint,
        reviewRequestIdHint,
      });
    }
  }

  return out;
}

/**
 * Reconciles incoming Helius webhook events idempotently against pending (`listed`) Solana bounties,
 * always re-verifying each transfer on-chain through `verifySolanaUsdcFundingTx` / `verifyEscrowFundingTx`.
 */
export async function reconcileHeliusWebhookPayload(
  payload,
  {
    treasuryAddress = getEscrowTreasuryAddress(),
    network = getSolanaNetwork(),
    usdcMint = "",
    checkTxRefUsed = isTxRefUsed,
    findPendingBounty = findPendingSolanaBountyForFunding,
    verifyUsdcTx = verifySolanaUsdcFundingTx,
    verifySolTx = verifyEscrowFundingTx,
    fundBounty = fundBountyEscrow,
  } = {},
) {
  const allTransfers = parseHeliusTreasuryTransfers(payload, {
    treasuryAddress,
    usdcMint,
    network,
  });
  const transfers = allTransfers.slice(0, MAX_WEBHOOK_TRANSFERS);

  const results = [];
  const seenKeys = new Set();
  let reconciled = 0;
  let alreadyReconciled = 0;
  let skipped = 0;
  let hasTransientError = false;

  for (const tr of transfers) {
    const dedupeKey = `${tr.signature}:${tr.asset}:${tr.fromWallet}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    try {
      if (await checkTxRefUsed(tr.signature, "solana")) {
        alreadyReconciled += 1;
        results.push({
          signature: tr.signature,
          asset: tr.asset,
          status: "already_reconciled",
        });
        continue;
      }

      const bounty = await findPendingBounty({
        bountyIdHint: tr.bountyIdHint,
        reviewRequestIdHint: tr.reviewRequestIdHint,
        fromWallet: tr.fromWallet,
        asset: tr.asset,
        amountMicroUsdc: tr.amountMicroUsdc,
        lamports: tr.lamports,
      });

      if (!bounty) {
        skipped += 1;
        results.push({
          signature: tr.signature,
          asset: tr.asset,
          status: "no_matching_bounty",
        });
        continue;
      }

      const storedNetwork =
        bounty.network === "mainnet-beta"
          ? "mainnet-beta"
          : bounty.network || (network === "mainnet-beta" ? "mainnet-beta" : "devnet");

      if (tr.asset === "USDC") {
        const canonical = resolveCanonicalSolanaUsdcMint(storedNetwork);
        if (!canonical.ok) {
          skipped += 1;
          results.push({
            signature: tr.signature,
            asset: "USDC",
            bountyId: bounty.id,
            status: "verification_failed",
            error: redactRpcApiKey(canonical.error),
          });
          continue;
        }

        const verified = await verifyUsdcTx({
          signature: tr.signature,
          fromWallet: tr.fromWallet,
          toTreasury: treasuryAddress,
          minMicroUsdc: centsToMicroUsdc(bounty.amount_cents),
          network: canonical.network,
        });

        if (!verified?.ok) {
          skipped += 1;
          const isTransient = Boolean(verified?.transientError) || isTransientErrorText(verified?.error);
          if (isTransient) hasTransientError = true;
          results.push({
            signature: tr.signature,
            asset: "USDC",
            bountyId: bounty.id,
            status: "verification_failed",
            ...(isTransient ? { transientError: true } : {}),
            error: redactRpcApiKey(verified?.error || "On-chain SPL USDC verification failed"),
          });
          continue;
        }

        const funded = await fundBounty({
          creatorUserId: bounty.creator_user_id,
          reviewRequestId: bounty.review_request_id,
          bountyId: bounty.id,
          expectedAmountCents: bounty.amount_cents,
          rail: "solana_usdc",
          txRef: verified.signature || tr.signature,
          metadata: {
            fundedVia: "solana_usdc",
            reconciledBy: "helius_webhook",
            asset: "USDC",
            chainFamily: "solana",
            network: verified.network || canonical.network,
            mintAddress: verified.mintAddress || canonical.usdcMint,
            fromWallet: verified.fromWallet || tr.fromWallet,
            microUsdc: verified.microUsdc || tr.amountMicroUsdc.toString(),
            memo: tr.memo,
          },
        });

        if (!funded?.ok) {
          const errText = String(funded?.error || "");
          if (/already\s+(been\s+used|funded)/i.test(errText)) {
            alreadyReconciled += 1;
            results.push({
              signature: tr.signature,
              asset: "USDC",
              bountyId: bounty.id,
              status: "already_reconciled",
            });
          } else {
            skipped += 1;
            const isTransient = isTransientErrorText(errText);
            if (isTransient) hasTransientError = true;
            results.push({
              signature: tr.signature,
              asset: "USDC",
              bountyId: bounty.id,
              status: "fund_failed",
              ...(isTransient ? { transientError: true } : {}),
              error: redactRpcApiKey(errText || "Failed to record escrow funding"),
            });
          }
          continue;
        }

        reconciled += 1;
        results.push({
          signature: tr.signature,
          asset: "USDC",
          bountyId: funded.bountyId || bounty.id,
          escrowIntentId: funded.escrowIntentId || "",
          status: "reconciled",
        });
        continue;
      }

      // Native SOL bounty reconciliation
      const minLamports = centsToLamports(bounty.amount_cents);
      if (minLamports < 1) {
        skipped += 1;
        results.push({
          signature: tr.signature,
          asset: "SOL",
          bountyId: bounty.id,
          status: "verification_failed",
          error: "Invalid bounty lamport amount",
        });
        continue;
      }

      const verified = await verifySolTx({
        signature: tr.signature,
        fromWallet: tr.fromWallet,
        minLamports,
        network: storedNetwork,
      });
      if (!verified?.ok) {
        skipped += 1;
        const isTransient = Boolean(verified?.transientError) || isTransientErrorText(verified?.error);
        if (isTransient) hasTransientError = true;
        results.push({
          signature: tr.signature,
          asset: "SOL",
          bountyId: bounty.id,
          status: "verification_failed",
          ...(isTransient ? { transientError: true } : {}),
          error: redactRpcApiKey(verified?.error || "On-chain SOL verification failed"),
        });
        continue;
      }

      const funded = await fundBounty({
        creatorUserId: bounty.creator_user_id,
        reviewRequestId: bounty.review_request_id,
        bountyId: bounty.id,
        expectedAmountCents: bounty.amount_cents,
        rail: "solana_privy",
        txRef: verified.signature || tr.signature,
        metadata: {
          fundedVia: "solana_privy",
          reconciledBy: "helius_webhook",
          asset: "SOL",
          chainFamily: "solana",
          network: storedNetwork,
          fromWallet: tr.fromWallet,
          lamports: verified.lamports || tr.lamports,
          memo: tr.memo,
        },
      });

      if (!funded?.ok) {
        const errText = String(funded?.error || "");
        if (/already\s+(been\s+used|funded)/i.test(errText)) {
          alreadyReconciled += 1;
          results.push({
            signature: tr.signature,
            asset: "SOL",
            bountyId: bounty.id,
            status: "already_reconciled",
          });
        } else {
          skipped += 1;
          const isTransient = isTransientErrorText(errText);
          if (isTransient) hasTransientError = true;
          results.push({
            signature: tr.signature,
            asset: "SOL",
            bountyId: bounty.id,
            status: "fund_failed",
            ...(isTransient ? { transientError: true } : {}),
            error: redactRpcApiKey(errText || "Failed to record SOL escrow funding"),
          });
        }
        continue;
      }

      reconciled += 1;
      results.push({
        signature: tr.signature,
        asset: "SOL",
        bountyId: funded.bountyId || bounty.id,
        escrowIntentId: funded.escrowIntentId || "",
        status: "reconciled",
      });
    } catch (err) {
      skipped += 1;
      hasTransientError = true;
      results.push({
        signature: tr.signature,
        asset: tr.asset,
        status: "transient_error",
        transientError: true,
        error: redactRpcApiKey(err?.message || "Transient reconciliation error"),
      });
    }
  }

  return {
    ok: true,
    processed: transfers.length,
    truncated: allTransfers.length > MAX_WEBHOOK_TRANSFERS,
    reconciled,
    alreadyReconciled,
    skipped,
    hasTransientError,
    results,
  };
}
