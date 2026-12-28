import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { deleteVideoForUser } from "@/lib/db/repositories";
import { updateVideoMeta } from "@/lib/db/platformRepositories";

const patchSchema = z.object({
  isPublic: z.boolean().optional(),
  visibility: z.enum(["public", "private"]).optional(),
  requireAccessCode: z.boolean().optional(),
  parentVideoId: z.string().max(64).optional(),
});

export async function PATCH(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_patch", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const parsed = await parseJsonBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const result = await updateVideoMeta({
    userId: session.userId,
    videoId: id,
    isPublic: body.isPublic,
    visibility: body.visibility,
    requireAccessCode: body.requireAccessCode,
    parentVideoId: body.parentVideoId,
  });
  if (!result.ok) {
    const status = result.error === "Video not found" ? 404 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ video: result.video });
}

export async function DELETE(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_del", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const removed = await deleteVideoForUser(id, session.userId);
  if (!removed?.ok) {
    return NextResponse.json(
      { error: removed?.error || "Video not found" },
      { status: removed?.status || 404 },
    );
  }
  return NextResponse.json({ ok: true, id });
}
