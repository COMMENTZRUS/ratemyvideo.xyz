import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import { getKycStatus, getLatestBountyForRequest } from "@/lib/db/settlementRepositories";
import { buildEscrowFundingParams } from "@/lib/solana/transfers.js";
import { solanaConfigured } from "@/lib/solana/config.js";

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!checkRateLimit(rateLimitKey(req, "rmv_escrow_info", session.userId), 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const requestId = req.nextUrl.searchParams.get("requestId") || "";
  if (!requestId) return NextResponse.json({ error: "requestId required" }, { status: 400 });

  const request = await getReviewRequestById(requestId);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }

  const bounty = await getLatestBountyForRequest(requestId, session.userId);
  if (!bounty) {
    return NextResponse.json({
      configured: solanaConfigured(),
      hasBounty: false,
      bountyStatus: "none",
      error: "Create a bounty first",
    });
  }

  const kyc = await getKycStatus(session.userId);
  const kycApproved = kyc?.status === "approved";

  if (bounty.status !== "listed") {
    return NextResponse.json({
      configured: solanaConfigured(),
      hasBounty: true,
      bountyStatus: bounty.status,
      amountCents: bounty.amount_cents,
      kycStatus: kyc?.status || "not_started",
      kycApproved,
    });
  }

  if (!solanaConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        hasBounty: true,
        bountyStatus: bounty.status,
        amountCents: bounty.amount_cents,
        kycStatus: kyc?.status || "not_started",
        kycApproved,
        error: "On-chain escrow is not enabled on this deployment.",
      },
      { status: 503 },
    );
  }

  return NextResponse.json({
    configured: true,
    hasBounty: true,
    bountyStatus: bounty.status,
    kycStatus: kyc?.status || "not_started",
    kycApproved,
    requestId,
    ...buildEscrowFundingParams(bounty.amount_cents),
    amountCents: bounty.amount_cents,
    rail: "solana_privy",
  });
}
