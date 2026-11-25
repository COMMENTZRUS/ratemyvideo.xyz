import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createGroupRoom } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  slug: z.string().trim().min(3).max(48),
  title: z.string().trim().max(200).optional(),
  reviewRequestId: z.string().max(64).optional().default(""),
});

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_grp", session.userId), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const result = await createGroupRoom({
    creatorUserId: session.userId,
    slug: body.slug,
    title: body.title,
    reviewRequestId: body.reviewRequestId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
