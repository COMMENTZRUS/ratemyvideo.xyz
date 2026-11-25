import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { tradePrediction } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  side: z.enum(["yes", "no"]),
  units: z.coerce.number().int().min(1).max(1000).optional().default(1),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_pdt", session.userId), 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { marketId } = await context.params;
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;

  const result = await tradePrediction({
    marketId,
    userId: session.userId,
    side: parsed.data.side,
    units: parsed.data.units,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 404 });
  }
  return NextResponse.json(result);
}
