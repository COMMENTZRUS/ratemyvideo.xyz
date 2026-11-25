import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { upsertSubscriptionPlan, listMySubscriptionPlans } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  name: z.string().trim().min(1, "Plan name is required").max(120),
  monthlyCents: z.coerce.number().int().min(0).max(1_000_000_000),
  reviewsQuota: z.coerce.number().int().min(1).max(500),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_sub_get", session.userId), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const plans = await listMySubscriptionPlans(session.userId);
  return NextResponse.json({ plans });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_sub_post", session.userId), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const result = await upsertSubscriptionPlan({
    creatorUserId: session.userId,
    name: body.name,
    monthlyCents: body.monthlyCents,
    reviewsQuota: body.reviewsQuota,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json(result, { status: 201 });
}
