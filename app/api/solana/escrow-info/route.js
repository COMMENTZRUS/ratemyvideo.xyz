import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import { getLatestBountyForRequest } from "@/lib/db/settlementRepositories";
import { buildEscrowFundingParams } from "@/lib/solana/transfers.js";
import { solanaConfigured } from "@/lib/solana/config.js";
import { buildDualChainUsdcEscrowInfo } from "@/lib/usdc/escrow.js";
import { PLATFORM_FEE_BPS, computeBountyFeeSplit } from "@/lib/rmv/bountyScoring.js";

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_escrow_info", session.userId), 60, 60_000))) {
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
    return NextResponse.json(
      {
        configured: solanaConfigured(),
        hasBounty: false,
        bountyStatus: "none",
        error: "Create a bounty first",
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const bountyAsset = String(bounty.asset || "USDC").toUpperCase();
  const bountyFamily = String(bounty.chain_family || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const dualChain = buildDualChainUsdcEscrowInfo({
    amountCents: bounty.amount_cents,
    chainFamily: bountyFamily,
    network: bounty.network || undefined,
    chainId: bounty.chain_id || 84532,
    tokenAddress: bounty.token_address || "",
  });

  const anyRailConfigured =
    dualChain.solanaUsdc.configured || dualChain.evmUsdc.configured || solanaConfigured();

  const feeSplit = computeBountyFeeSplit(
    bounty.amount_cents,
    Number(bounty.platform_fee_bps ?? PLATFORM_FEE_BPS),
  );

  const common = {
    hasBounty: true,
    bountyStatus: bounty.status,
    amountCents: bounty.amount_cents,
    platformFeeBps: feeSplit.feeBps,
    platformFeeCents: feeSplit.feeCents,
    netPoolCents: feeSplit.netPoolCents,
    minTopPercentile: bounty.min_top_percentile || 20,
    asset: bountyAsset,
    chainFamily: bountyFamily,
    termsNote: bounty.terms_note || "",
    kycRequired: false,
    kycApproved: true,
    bountyId: bounty.id,
    requestId,
    ...dualChain,
  };

  if (bounty.status !== "listed") {
    return NextResponse.json(
      {
        configured: anyRailConfigured,
        ...common,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  if (!anyRailConfigured) {
    return NextResponse.json(
      {
        configured: false,
        ...common,
        error: "On-chain escrow treasury is not configured on this deployment.",
      },
      { status: 503, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  return NextResponse.json(
    {
      configured: anyRailConfigured,
      ...common,
      ...buildEscrowFundingParams(bounty.amount_cents),
      rail: bountyFamily === "evm" ? "evm_usdc" : bountyAsset === "SOL" ? "solana_privy" : "solana_usdc",
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
