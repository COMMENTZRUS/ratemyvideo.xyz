import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getAbCampaignWithInsight } from "@/lib/db/repositories";

export async function GET(req, context) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_ab1_get", session?.userId || ""),
    120,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const insight = await getAbCampaignWithInsight(id, session.userId);
  if (!insight) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json(insight);
}
