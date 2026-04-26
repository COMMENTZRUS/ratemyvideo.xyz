import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { tradePrediction } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  side: z.enum(["yes", "no"]),
  units: z.coerce.number().int().min(1).max(1000).optional().default(1),
});

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_pdt:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { marketId } = await context.params;
  const body = postSchema.parse(await req.json());
  const result = await tradePrediction({
    marketId,
    userId: session.userId,
    side: body.side,
    units: body.units,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
