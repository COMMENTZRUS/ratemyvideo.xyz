import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getKycStatus, fundBountyEscrow } from "@/lib/db/settlementRepositories";
import { verifyEscrowFundingTx, centsToLamports } from "@/lib/solana/transfers.js";
import { solanaConfigured } from "@/lib/solana/config.js";

const postSchema = z.object({
  txRef: z.string().min(32).max(255),
  fromWallet: z.string().min(32).max(255),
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

  if (!solanaConfigured()) {
    return NextResponse.json({ error: "Solana escrow not configured on server" }, { status: 503 });
  }

  const { hasDatabase, sql } = await import("@/lib/db/client");
  let minLamports = 1;
  if (hasDatabase()) {
    const bRes = await sql(
      "select amount_cents from rmv_bounties where review_request_id = $1 order by created_at desc limit 1",
      [id],
    );
    if (!bRes.rows[0]) return NextResponse.json({ error: "Create a bounty first" }, { status: 400 });
    minLamports = centsToLamports(bRes.rows[0].amount_cents);
  }

  const verified = await verifyEscrowFundingTx({
    signature: body.txRef,
    fromWallet: body.fromWallet,
    minLamports,
  });
  if (!verified.ok) {
    return NextResponse.json({ error: verified.error || "On-chain funding verification failed" }, { status: 400 });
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
