import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getKycStatus, settleBounty } from "@/lib/db/settlementRepositories";

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_bty_settle:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const kyc = await getKycStatus(session.userId);
  if (kyc.status !== "approved") {
    return NextResponse.json({ error: "KYC approval required before settlement." }, { status: 403 });
  }
  const { id } = await context.params;
  const result = await settleBounty({ creatorUserId: session.userId, reviewRequestId: id });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    ...result,
    note:
      "Settlement posts payouts to winner ledger and payout items. Replace simulated external refs with real Solana/Stripe transfer ids.",
  });
}
