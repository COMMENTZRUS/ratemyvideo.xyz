import { NextResponse } from "next/server";
import { listPublicReviewsForRequest, getReviewRequestById } from "@/lib/db/repositories";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target.js";

export async function GET(_req, context) {
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const reviews = (await listPublicReviewsForRequest(id)) || [];
  let bounty = null;
  if (hasDatabase()) {
    const bRes = await sql(
      "select id, amount_cents, currency, min_top_percentile, status, created_at from rmv_bounties where review_request_id = $1 order by created_at desc limit 1",
      [id],
    );
    bounty = bRes.rows[0] || null;
  } else {
    bounty = getStore().bounties.find((b) => b.review_request_id === id) || null;
  }

  return NextResponse.json({
    request: {
      id: request.id,
      title: request.title,
      brief: request.brief,
      status: request.status,
      createdAt: request.created_at || request.createdAt,
    },
    reviews: reviews.map((r) => ({
      id: r.id,
      body: r.body,
      scores: r.scores,
      keepWatching: r.keep_watching || r.keepWatching,
      protocolCommentId: r.protocol_comment_id || r.protocolCommentId || "",
      protocolCid: r.protocol_cid || r.protocolCid || "",
      commitmentStatus: r.commitment_status || r.commitmentStatus || "",
      solanaCommitTx: r.solana_commit_tx || r.solanaCommitTx || "",
      createdAt: r.created_at || r.createdAt,
    })),
    bounty,
    threadTarget: reviewRequestThreadTarget(id),
  });
}
