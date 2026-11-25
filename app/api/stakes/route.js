import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createStakeRecord, listStakesForUser } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  contextType: z.string().trim().min(1).max(32),
  contextId: z.string().trim().min(1).max(128),
  amountLabel: z.string().trim().min(1).max(120),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_stk_get", session.userId), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const stakes = await listStakesForUser(session.userId);
  return NextResponse.json({ stakes });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_stk_post", session.userId), 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const result = await createStakeRecord({
    userId: session.userId,
    contextType: body.contextType,
    contextId: body.contextId,
    amountLabel: body.amountLabel,
  });
  return NextResponse.json(result, { status: 201 });
}
