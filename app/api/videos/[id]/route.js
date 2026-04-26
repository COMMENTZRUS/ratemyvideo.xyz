import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { updateVideoMeta } from "@/lib/db/platformRepositories";

const patchSchema = z.object({
  isPublic: z.boolean().optional(),
  parentVideoId: z.string().max(64).optional(),
});

export async function PATCH(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_vid_patch:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const body = patchSchema.parse(await req.json());
  const result = await updateVideoMeta({
    userId: session.userId,
    videoId: id,
    isPublic: body.isPublic,
    parentVideoId: body.parentVideoId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 404 });
  }
  return NextResponse.json({ video: result.video });
}
