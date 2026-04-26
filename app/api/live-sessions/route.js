import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createLiveSession } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  reviewRequestId: z.string().min(1),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_liv_post:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createLiveSession({ hostUserId: session.userId, reviewRequestId: body.reviewRequestId });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
