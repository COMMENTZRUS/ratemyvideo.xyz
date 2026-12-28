import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { addPayoutAccount, listPayoutAccounts } from "@/lib/db/settlementRepositories";

const postSchema = z.object({
  rail: z.enum(["solana_privy"]).optional().default("solana_privy"),
  handle: z.string().trim().min(32, "Enter a valid Solana wallet address").max(128),
  isDefault: z.boolean().optional().default(true),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_payout_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const accounts = await listPayoutAccounts(session.userId);
  return NextResponse.json({ accounts });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_payout_post", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const result = await addPayoutAccount({
    userId: session.userId,
    rail: body.rail,
    handle: body.handle,
    isDefault: body.isDefault,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(
    {
      account: result.account,
      note: "Solana wallet saved for bounty payouts.",
    },
    { status: 201 },
  );
}
