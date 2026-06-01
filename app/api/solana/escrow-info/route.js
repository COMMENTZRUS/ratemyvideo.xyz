import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getReviewRequestById } from "@/lib/db/repositories";
import { hasDatabase, sql } from "@/lib/db/client";
import { buildEscrowFundingParams } from "@/lib/solana/transfers.js";
import { solanaConfigured } from "@/lib/solana/config.js";

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const requestId = req.nextUrl.searchParams.get("requestId") || "";
  if (!requestId) return NextResponse.json({ error: "requestId required" }, { status: 400 });

  const request = await getReviewRequestById(requestId);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }

  let amountCents = 0;
  if (hasDatabase()) {
    const bRes = await sql(
      "select amount_cents, status from rmv_bounties where review_request_id = $1 order by created_at desc limit 1",
      [requestId],
    );
    const bounty = bRes.rows[0];
    if (!bounty) return NextResponse.json({ error: "Create a bounty first" }, { status: 400 });
    if (bounty.status === "funded" || bounty.status === "settled") {
      return NextResponse.json({ error: "Bounty already funded" }, { status: 400 });
    }
    amountCents = bounty.amount_cents;
  }

  if (!solanaConfigured()) {
    return NextResponse.json({
      configured: false,
      error: "Set SOLANA_RPC_URL and SOLANA_ESCROW_TREASURY",
    }, { status: 503 });
  }

  return NextResponse.json({
    configured: true,
    requestId,
    ...buildEscrowFundingParams(amountCents),
    amountCents,
    rail: "solana_privy",
  });
}
