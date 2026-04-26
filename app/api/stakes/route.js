import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createStakeRecord, listStakesForUser } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  contextType: z.string().max(32),
  contextId: z.string().max(128),
  amountLabel: z.string().max(120),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const stakes = await listStakesForUser(session.userId);
  return NextResponse.json({ stakes });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_stk:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createStakeRecord({
    userId: session.userId,
    contextType: body.contextType,
    contextId: body.contextId,
    amountLabel: body.amountLabel,
  });
  return NextResponse.json(result);
}
