import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getKycStatus, fundBountyEscrow } from "@/lib/db/settlementRepositories";

const postSchema = z.object({
  rail: z.enum(["solana_privy", "stripe"]).optional().default("solana_privy"),
  txRef: z.string().max(255).optional().default(""),
});

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_bty_fund:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const kyc = await getKycStatus(session.userId);
  if (kyc.status !== "approved") {
    return NextResponse.json({ error: "KYC approval required before funding escrow." }, { status: 403 });
  }
  const { id } = await context.params;
  const body = postSchema.parse(await req.json());
  const result = await fundBountyEscrow({
    creatorUserId: session.userId,
    reviewRequestId: id,
    rail: body.rail,
    txRef: body.txRef,
    metadata: { fundedVia: body.rail },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    ...result,
    note:
      body.rail === "solana_privy"
        ? "Escrow recorded on Solana rail (application ledger). Integrate on-chain transaction verification for final production."
        : "Escrow recorded on Stripe rail (application ledger). Integrate Stripe PaymentIntents/Transfers for final production.",
  });
}
