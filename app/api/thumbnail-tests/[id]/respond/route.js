import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { submitThumbnailTestResponse } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  pickedVariantId: z.string().min(1),
  body: z.string().trim().min(5, "Please explain your pick (at least 5 characters)").max(8000),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_tt_rsp", session.userId), 80, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const result = await submitThumbnailTestResponse({
    testId: id,
    reviewerUserId: session.userId,
    pickedVariantId: body.pickedVariantId,
    body: body.body,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true, responseCount: result.responseCount }, { status: 201 });
}
