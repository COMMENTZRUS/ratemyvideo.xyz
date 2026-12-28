import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { listReviewTemplates } from "@/lib/db/repositories";

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_tpl_get"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const templates = await listReviewTemplates();
  return NextResponse.json(
    { templates },
    { headers: { "Cache-Control": "public, s-maxage=15, stale-while-revalidate=60" } },
  );
}
