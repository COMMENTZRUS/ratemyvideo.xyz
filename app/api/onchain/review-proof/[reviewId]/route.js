import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { syncReviewOnChainProof, attestReviewOnChain } from "@/lib/onchain/reviewAttestation.js";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";
import { getReviewRequestById, getVideoById } from "@/lib/db/repositories";
import { buildFeedbackProofPayload, hashFeedbackProof } from "@/lib/rmv/proof.js";
import { parsePublicKey } from "@/lib/solana/config.js";

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_onchain_post", session.userId), 20, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { reviewId } = await context.params;
  let review = null;
  if (hasDatabase()) {
    const res = await sql("select * from rmv_reviews where id = $1 limit 1", [reviewId]);
    review = res.rows[0];
  } else {
    review = getStore().reviews.find((r) => r.id === reviewId);
  }
  if (!review) return NextResponse.json({ error: "Review not found" }, { status: 404 });

  const requestId = review.request_id || review.requestId;
  const parentReq = requestId ? await getReviewRequestById(requestId) : null;
  const reviewerId = review.reviewer_user_id || review.reviewerUserId;
  const requestOwnerId = parentReq?.user_id || parentReq?.userId;
  const isAuthorized =
    session.userId === reviewerId ||
    session.userId === requestOwnerId ||
    isRmvAdmin(session.privyUserId);

  if (!isAuthorized) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const protocolCommentId = review.protocol_comment_id || review.protocolCommentId || "";
  const synced = await syncReviewOnChainProof({ reviewId, protocolCommentId });
  if (!synced.ok) return NextResponse.json({ error: synced.error }, { status: 400 });

  const payload = buildFeedbackProofPayload({
    reviewId,
    reviewerUserId: reviewerId,
    body: review.body,
    scores: review.scores,
    keepWatching: review.keep_watching || review.keepWatching,
    createdAt: review.created_at || review.createdAt,
  });
  const contentHash = hashFeedbackProof(payload);

  const existingAttestationTx = review.attestation_tx || review.attestationTx || "";
  let attestation = existingAttestationTx
    ? { ok: true, alreadyAttested: true, attestationTx: existingAttestationTx }
    : { skipped: true };

  if (!existingAttestationTx) {
    const body = await req.json().catch(() => ({}));
    const reviewerWallet = String(body?.reviewerWallet || "").trim();
    if (reviewerWallet) {
      if (!parsePublicKey(reviewerWallet)) {
        return NextResponse.json({ error: "Invalid Solana reviewerWallet address" }, { status: 400 });
      }
      attestation = await attestReviewOnChain({ reviewId, reviewerWallet, contentHash });
    }
  }

  const finalAttestationTx = attestation.attestationTx || existingAttestationTx || "";

  if (hasDatabase()) {
    await sql(
      `update rmv_reviews set commitment_status = $2, solana_commit_tx = $3, solana_record_pubkey = $4, attestation_tx = $5 where id = $1`,
      [
        reviewId,
        synced.commitmentStatus,
        synced.solanaTx,
        synced.solanaRecord,
        finalAttestationTx,
      ],
    );
    await sql(
      `insert into rmv_feedback_proofs (review_id, content_hash, attestation, onchain_tx, commitment_status)
       values ($1,$2,$3::jsonb,$4,$5)
       on conflict (review_id) do update set content_hash = excluded.content_hash, attestation = excluded.attestation,
         onchain_tx = excluded.onchain_tx, commitment_status = excluded.commitment_status`,
      [
        reviewId,
        contentHash,
        JSON.stringify({ protocol: synced, attestation }),
        finalAttestationTx || synced.solanaTx || "",
        synced.commitmentStatus,
      ],
    );
  } else {
    review.commitmentStatus = synced.commitmentStatus;
    review.commitment_status = synced.commitmentStatus;
    review.solanaCommitTx = synced.solanaTx;
    review.solana_commit_tx = synced.solanaTx;
    review.solanaRecordPubkey = synced.solanaRecord;
    review.attestationTx = finalAttestationTx;
    review.attestation_tx = finalAttestationTx;
    const db = getStore();
    const existingProof = db.feedbackProofs?.find(
      (p) => p.reviewId === reviewId || p.review_id === reviewId,
    );
    const proofObj = {
      reviewId,
      review_id: reviewId,
      contentHash,
      content_hash: contentHash,
      attestation: { protocol: synced, attestation },
      onchain_tx: finalAttestationTx || synced.solanaTx || "",
      commitment_status: synced.commitmentStatus,
    };
    if (existingProof) Object.assign(existingProof, proofObj);
    else db.feedbackProofs?.push(proofObj);
  }

  return NextResponse.json({
    ok: true,
    reviewId,
    contentHash,
    protocol: synced,
    attestation,
  });
}

export async function GET(req, context) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_onchain_get"), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { reviewId } = await context.params;
  const session = await getSession();

  if (hasDatabase()) {
    const res = await sql(
      `select r.id, r.request_id, r.reviewer_user_id, r.protocol_comment_id, r.commitment_status,
              r.solana_commit_tx, r.solana_record_pubkey, r.attestation_tx,
              p.content_hash, p.onchain_tx, p.commitment_status as proof_status,
              req.user_id as request_owner_id, v.is_public
       from rmv_reviews r
       join rmv_review_requests req on req.id = r.request_id
       join rmv_videos v on v.id = req.video_id
       left join rmv_feedback_proofs p on p.review_id = r.id
       where r.id = $1 limit 1`,
      [reviewId],
    );
    const row = res.rows[0];
    if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const canView =
      Boolean(row.is_public) ||
      session?.userId === row.reviewer_user_id ||
      session?.userId === row.request_owner_id ||
      isRmvAdmin(session?.privyUserId);
    if (!canView) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({
      id: row.id,
      protocol_comment_id: row.protocol_comment_id,
      commitment_status: row.commitment_status,
      solana_commit_tx: row.solana_commit_tx,
      solana_record_pubkey: row.solana_record_pubkey,
      attestation_tx: row.attestation_tx,
      content_hash: row.content_hash,
      onchain_tx: row.onchain_tx,
      proof_status: row.proof_status,
    });
  }

  const db = getStore();
  const review = db.reviews.find((r) => r.id === reviewId);
  if (!review) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const parentReq = await getReviewRequestById(review.requestId);
  const video = parentReq ? await getVideoById(parentReq.videoId || parentReq.video_id) : null;
  const canView =
    Boolean(video?.isPublic || video?.is_public) ||
    session?.userId === review.reviewerUserId ||
    session?.userId === (parentReq?.userId || parentReq?.user_id) ||
    isRmvAdmin(session?.privyUserId);
  if (!canView) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const proof = db.feedbackProofs?.find((p) => p.review_id === reviewId || p.reviewId === reviewId);
  return NextResponse.json({
    id: review.id,
    protocol_comment_id: review.protocolCommentId || "",
    commitment_status: review.commitmentStatus || "",
    solana_commit_tx: review.solanaCommitTx || "",
    solana_record_pubkey: review.solanaRecordPubkey || "",
    attestation_tx: review.attestationTx || "",
    content_hash: proof?.content_hash || proof?.contentHash || "",
    onchain_tx: proof?.onchain_tx || "",
    proof_status: proof?.commitment_status || "",
  });
}
