import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { submitThumbnailTestResponse } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  pickedVariantId: z.string().min(1),
  body: z.string().min(5).max(8000),
});

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_tt_rsp:${ip}`, 80, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const body = postSchema.parse(await req.json());
  const result = await submitThumbnailTestResponse({
    testId: id,
    reviewerUserId: session.userId,
    pickedVariantId: body.pickedVariantId,
    body: body.body,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, responseCount: result.responseCount });
}
