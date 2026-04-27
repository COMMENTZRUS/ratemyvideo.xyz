import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { addPayoutAccount, listPayoutAccounts } from "@/lib/db/settlementRepositories";

const postSchema = z.object({
  rail: z.enum(["solana_privy", "stripe"]),
  handle: z.string().min(3).max(500),
  isDefault: z.boolean().optional().default(true),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_payout_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const accounts = await listPayoutAccounts(session.userId);
  return NextResponse.json({ accounts });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_payout_post:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = postSchema.parse(await req.json());
  const result = await addPayoutAccount({
    userId: session.userId,
    rail: body.rail,
    handle: body.handle,
    isDefault: body.isDefault,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    account: result.account,
    note:
      body.rail === "solana_privy"
        ? "Use a Solana wallet you control via Privy."
        : "Use a Stripe Connect account id or destination id.",
  });
}
