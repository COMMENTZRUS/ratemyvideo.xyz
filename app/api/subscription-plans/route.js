import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { upsertSubscriptionPlan, listMySubscriptionPlans } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  name: z.string().max(120),
  monthlyCents: z.coerce.number().int().min(0).max(1_000_000_000),
  reviewsQuota: z.coerce.number().int().min(1).max(500),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const plans = await listMySubscriptionPlans(session.userId);
  return NextResponse.json({ plans });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_sub_post:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await upsertSubscriptionPlan({
    creatorUserId: session.userId,
    name: body.name,
    monthlyCents: body.monthlyCents,
    reviewsQuota: body.reviewsQuota,
  });
  return NextResponse.json({
    ...result,
    disclaimer: "Plan catalog only — billing / entitlements not wired.",
  });
}
