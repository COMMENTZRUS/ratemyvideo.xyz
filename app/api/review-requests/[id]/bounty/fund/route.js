import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import {
  getKycStatus,
  getLatestBountyForRequest,
  fundBountyEscrow,
  isTxRefUsed,
} from "@/lib/db/settlementRepositories";
import { verifyEscrowFundingTx, centsToLamports } from "@/lib/solana/transfers.js";
import { parsePublicKey, solanaConfigured } from "@/lib/solana/config.js";

const postSchema = z.object({
  txRef: z.string().trim().min(32).max(255),
  fromWallet: z.string().trim().min(32).max(255),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit(rateLimitKey(req, "rmv_bty_fund", session.userId), 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const kyc = await getKycStatus(session.userId);
  if (kyc.status !== "approved") {
    return NextResponse.json({ error: "KYC approval required before funding escrow." }, { status: 403 });
  }

  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!parsePublicKey(body.fromWallet)) {
    return NextResponse.json({ error: "Invalid Solana wallet address" }, { status: 400 });
  }
  if (!solanaConfigured()) {
    return NextResponse.json({ error: "Solana escrow is not configured on this server" }, { status: 503 });
  }

  const bounty = await getLatestBountyForRequest(id, session.userId);
  if (!bounty) {
    return NextResponse.json({ error: "Create a bounty first" }, { status: 400 });
  }
  if (bounty.status !== "listed") {
    return NextResponse.json({ error: "Bounty is already funded or settled" }, { status: 409 });
  }
  if (await isTxRefUsed(body.txRef)) {
    return NextResponse.json(
      { error: "Transaction signature has already been used to fund a bounty" },
      { status: 409 },
    );
  }

  const minLamports = centsToLamports(bounty.amount_cents);
  if (minLamports < 1) {
    return NextResponse.json({ error: "Bounty amount is invalid" }, { status: 400 });
  }

  const verified = await verifyEscrowFundingTx({
    signature: body.txRef,
    fromWallet: body.fromWallet,
    minLamports,
  });
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.error || "On-chain funding verification failed" },
      { status: 400 },
    );
  }

  const result = await fundBountyEscrow({
    creatorUserId: session.userId,
    reviewRequestId: id,
    rail: "solana_privy",
    txRef: body.txRef,
    metadata: {
      fundedVia: "solana_privy",
      fromWallet: body.fromWallet,
      lamports: verified.lamports,
    },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    ...result,
    verified: true,
    lamports: verified.lamports,
    note: "Escrow funded via verified Solana transfer to treasury.",
  });
}
