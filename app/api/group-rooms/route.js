import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createGroupRoom } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  slug: z.string().min(3).max(48),
  title: z.string().max(200).optional(),
  reviewRequestId: z.string().max(64).optional().default(""),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_grp:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createGroupRoom({
    creatorUserId: session.userId,
    slug: body.slug,
    title: body.title,
    reviewRequestId: body.reviewRequestId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
