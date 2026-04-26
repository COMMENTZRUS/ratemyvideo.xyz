import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  getReviewRequestById,
  benchmarkPercentileForRequest,
  listReviewTemplates,
} from "@/lib/db/repositories";

export async function GET(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_bmk_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const slug = request.template_slug || request.templateSlug || "general";
  const templates = await listReviewTemplates();
  const t = templates.find((x) => x.slug === slug);
  const cohort = t?.category || slug;
  const benchmark = benchmarkPercentileForRequest(id, cohort);
  return NextResponse.json({
    requestId: id,
    templateSlug: slug,
    ...benchmark,
    headline: `Your video scores higher than ${benchmark.percentile}% of similar ${cohort} videos (illustrative).`,
  });
}
