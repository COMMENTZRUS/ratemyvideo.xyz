import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  getReviewRequestById,
  computeBenchmarkPercentileForRequest,
  listReviewTemplates,
} from "@/lib/db/repositories";

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_bmk_get", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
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
  const benchmark = await computeBenchmarkPercentileForRequest(id, cohort);
  return NextResponse.json({
    requestId: id,
    templateSlug: slug,
    ...benchmark,
    headline:
      benchmark.percentile !== null
        ? `Your video scores at the ${benchmark.percentile}th percentile across ${benchmark.sampleSize} scored requests.`
        : benchmark.note,
  });
}
