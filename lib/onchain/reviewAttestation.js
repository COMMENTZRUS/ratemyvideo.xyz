import { createHash } from "crypto";
import { fetchCommentProof } from "@/lib/commentProtocol/proof.js";
import { sendSolPayout, centsToLamports } from "@/lib/solana/transfers.js";
import { solanaPayoutsConfigured } from "@/lib/solana/config.js";

/** Sync Comment Protocol on-chain commitment metadata for a review. */
export async function syncReviewOnChainProof({ reviewId, protocolCommentId }) {
  if (!protocolCommentId) {
    return { ok: false, error: "No protocol comment id" };
  }
  const proof = await fetchCommentProof(protocolCommentId);
  if (!proof) {
    return { ok: false, error: "Comment proof not found on Comment Protocol" };
  }
  return {
    ok: true,
    reviewId,
    protocolCommentId,
    commitmentStatus: proof.commitmentStatus || "indexed",
    solanaTx: proof.solana_tx || "",
    solanaRecord: proof.solana_record || "",
    cid: proof.cid || "",
    leafHash: proof.leaf_hash || "",
  };
}

/** Optional micro-attestation: 1-lamport memo-style payout tagging review (devnet demo). */
export async function attestReviewOnChain({ reviewId, reviewerWallet, contentHash }) {
  if (!solanaPayoutsConfigured() || !reviewerWallet) {
    return {
      ok: true,
      skipped: true,
      reason: "On-chain attestation skipped (treasury not configured or no wallet)",
    };
  }
  const memo = createHash("sha256")
    .update(`rmv:review:${reviewId}:${contentHash}`)
    .digest("hex")
    .slice(0, 16);
  const result = await sendSolPayout({
    toWallet: reviewerWallet,
    lamports: 1,
    memo,
  });
  if (!result.ok) return result;
  return { ok: true, attestationTx: result.signature, memo };
}

export { centsToLamports };
