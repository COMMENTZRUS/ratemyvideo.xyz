import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getOrCreateChatThread, listChatThreadsForUser } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  otherUserId: z.string().min(1),
  reviewRequestId: z.string().max(64).optional().default(""),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const threads = await listChatThreadsForUser(session.userId);
  return NextResponse.json({ threads });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_cht:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await getOrCreateChatThread({
    userId: session.userId,
    otherUserId: body.otherUserId,
    reviewRequestId: body.reviewRequestId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
