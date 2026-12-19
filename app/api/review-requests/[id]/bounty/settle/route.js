import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getKycStatus, settleBounty } from "@/lib/db/settlementRepositories";

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit(rateLimitKey(req, "rmv_bty_settle", session.userId), 10, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const kyc = await getKycStatus(session.userId);
  if (kyc.status !== "approved") {
    return NextResponse.json({ error: "KYC approval required before settlement." }, { status: 403 });
  }
  let body = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const orderedReviewIds = Array.isArray(body?.orderedReviewIds) ? body.orderedReviewIds : null;

  const { id } = await context.params;
  const result = await settleBounty({
    creatorUserId: session.userId,
    reviewRequestId: id,
    orderedReviewIds,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    ...result,
    note: result.chainPayouts?.configured
      ? "Settlement completed with on-chain Solana transfers to winner wallets."
      : "Settlement posted to ledger.",
  });
}
