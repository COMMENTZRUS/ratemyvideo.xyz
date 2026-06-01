import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { syncReviewOnChainProof, attestReviewOnChain } from "@/lib/onchain/reviewAttestation.js";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";
import { buildFeedbackProofPayload, hashFeedbackProof } from "@/lib/rmv/proof.js";

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_onchain:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { reviewId } = await context.params;
  let review = null;
  if (hasDatabase()) {
    const res = await sql("select * from rmv_reviews where id = $1 limit 1", [reviewId]);
    review = res.rows[0];
  } else {
    review = getStore().reviews.find((r) => r.id === reviewId);
  }
  if (!review) return NextResponse.json({ error: "Review not found" }, { status: 404 });

  const protocolCommentId = review.protocol_comment_id || review.protocolCommentId || "";
  const synced = await syncReviewOnChainProof({ reviewId, protocolCommentId });
  if (!synced.ok) return NextResponse.json({ error: synced.error }, { status: 400 });

  const payload = buildFeedbackProofPayload({
    reviewId,
    reviewerUserId: review.reviewer_user_id || review.reviewerUserId,
    body: review.body,
    scores: review.scores,
    keepWatching: review.keep_watching || review.keepWatching,
    createdAt: review.created_at || review.createdAt,
  });
  const contentHash = hashFeedbackProof(payload);

  let attestation = { skipped: true };
  const body = await req.json().catch(() => ({}));
  const reviewerWallet = String(body.reviewerWallet || "").trim();
  if (reviewerWallet) {
    attestation = await attestReviewOnChain({ reviewId, reviewerWallet, contentHash });
  }

  if (hasDatabase()) {
    await sql(
      `update rmv_reviews set commitment_status = $2, solana_commit_tx = $3, solana_record_pubkey = $4, attestation_tx = $5 where id = $1`,
      [
        reviewId,
        synced.commitmentStatus,
        synced.solanaTx,
        synced.solanaRecord,
        attestation.attestationTx || "",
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
        attestation.attestationTx || synced.solanaTx || "",
        synced.commitmentStatus,
      ],
    );
  }

  return NextResponse.json({
    ok: true,
    reviewId,
    contentHash,
    protocol: synced,
    attestation,
  });
}

export async function GET(_req, context) {
  const { reviewId } = await context.params;
  if (hasDatabase()) {
    const res = await sql(
      `select r.id, r.protocol_comment_id, r.commitment_status, r.solana_commit_tx, r.solana_record_pubkey, r.attestation_tx,
              p.content_hash, p.onchain_tx, p.commitment_status as proof_status
       from rmv_reviews r
       left join rmv_feedback_proofs p on p.review_id = r.id
       where r.id = $1 limit 1`,
      [reviewId],
    );
    if (!res.rows[0]) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(res.rows[0]);
  }
  const db = getStore();
  const review = db.reviews.find((r) => r.id === reviewId);
  if (!review) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const proof = db.feedbackProofs?.find((p) => p.review_id === reviewId);
  return NextResponse.json({ ...review, proof });
}
