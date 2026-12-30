import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { settleBounty } from "@/lib/db/settlementRepositories";

export const maxDuration = 60;

const settleSchema = z.object({
  orderedReviewIds: z.array(z.string().trim().min(1).max(64)).max(500).optional(),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_bty_settle", session.userId), 10, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  let rawBody = {};
  try {
    const text = await req.text();
    if (text && text.trim()) {
      rawBody = JSON.parse(text);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = settleSchema.safeParse(rawBody && typeof rawBody === "object" ? rawBody : {});
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error?.issues?.[0]?.message || "Invalid settlement payload" },
      { status: 400 },
    );
  }
  const orderedReviewIds = parsed.data?.orderedReviewIds ?? null;

  const { id } = await context.params;
  const result = await settleBounty({
    creatorUserId: session.userId,
    reviewRequestId: id,
    orderedReviewIds,
  });
  if (!result.ok) {
    const status = result.status === 503 ? 503 : result.status || 400;
    return NextResponse.json({ error: result.error }, { status });
  }

  const hasMore = Boolean(result.hasMore);
  const remainingCount = Number(result.remainingCount || 0);
  const failedCount = Number(result.failedCount || 0);

  return NextResponse.json({
    ...result,
    hasMore,
    remainingCount,
    failedCount,
    note: hasMore
      ? `Partial settlement processed (${remainingCount} winner${remainingCount === 1 ? "" : "s"} remaining). Click Continue/Retry Payouts to finish.`
      : result.chainPayouts?.configured
        ? "Settlement completed with on-chain Solana transfers to winner wallets."
        : "Settlement posted to ledger.",
  });
}
