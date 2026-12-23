import { createHash } from "crypto";
import { fetchCommentProof } from "../commentProtocol/adapter.js";
import { sendSolPayout, centsToLamports } from "../solana/transfers.js";
import { solanaPayoutsConfigured } from "../solana/config.js";

/** Extract normalized on-chain commitment fields from a Comment Protocol proof payload. */
export function extractProofCommitment(proof) {
  if (!proof || typeof proof !== "object") {
    return {
      commitmentStatus: "indexed",
      solanaTx: "",
      solanaRecord: "",
      cid: "",
      leafHash: "",
    };
  }
  const solanaTx = String(
    proof.commitTxSignature ||
      proof.solana_tx ||
      proof.solanaTx ||
      proof.batch?.commitTxSignature ||
      "",
  ).trim();
  const solanaRecord = String(
    proof.solana_record ||
      proof.solanaRecord ||
      proof.onChainBatchId ||
      proof.batch?.id ||
      "",
  ).trim();
  const cid = String(proof.cid || proof.ipfsCid || "").trim();
  const leafHash = String(proof.leaf_hash || proof.leafHash || "").trim();
  const arweaveTxId = String(proof.arweaveTxId || proof.arweave_tx_id || "").trim();
  const forceIncludeTxSig = String(
    proof.forceIncludeTxSig || proof.force_include_tx_sig || "",
  ).trim();
  const commitmentStatus = String(
    proof.commitmentStatus ||
      proof.commitment_status ||
      (solanaTx ? "committed" : proof.verifiedOnChain ? "verified" : "indexed"),
  ).trim();

  return {
    commitmentStatus,
    solanaTx,
    solanaRecord,
    cid,
    leafHash,
    arweaveTxId,
    forceIncludeTxSig,
  };
}

/** Sync Comment Protocol on-chain commitment metadata for a review. */
export async function syncReviewOnChainProof({ reviewId, protocolCommentId }) {
  if (!protocolCommentId) {
    return { ok: false, error: "No protocol comment id" };
  }
  const proof = await fetchCommentProof(protocolCommentId);
  if (!proof) {
    return { ok: false, error: "Comment proof not found on Comment Protocol" };
  }
  const extracted = extractProofCommitment(proof);
  return {
    ok: true,
    reviewId,
    protocolCommentId,
    ...extracted,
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
