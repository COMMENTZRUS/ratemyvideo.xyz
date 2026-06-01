import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createVideo, listVideosForUser } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimit } from "@/lib/security/rateLimit";

const postSchema = z.object({
  storageKey: z.string().min(1),
  blobUrl: z.string().optional().default(""),
  title: z.string().min(1).max(500),
  description: z.string().max(5000).optional().default(""),
  mimeType: z.string().optional().default("video/mp4"),
  filename: z.string().optional(),
  dataBase64: z.string().optional(),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_videos_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rows = await listVideosForUser(session.userId);
  return NextResponse.json({ videos: rows });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_videos_post:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const json = await req.json();
  const body = postSchema.parse(json);

  let video = await createVideo({
    userId: session.userId,
    storageKey: body.storageKey,
    blobUrl: body.blobUrl,
    title: body.title,
    description: body.description,
  });

  const panorama = await uploadAndRegisterPanoramaVideo({
    rmvVideoId: video.id,
    title: body.title,
    filename: body.filename || "upload.mp4",
    mimeType: body.mimeType,
    dataBase64: body.dataBase64,
    fallbackSourceUrl: body.blobUrl || "",
  });

  if (panorama.ok && panorama.panoramaVideoId) {
    const { updateVideoPanoramaId } = await import("@/lib/db/repositories");
    const updated = await updateVideoPanoramaId(video.id, session.userId, panorama.panoramaVideoId);
    if (updated) video = updated;
  }

  return NextResponse.json({
    video,
    panorama: panorama.skipped
      ? { skipped: true, reason: panorama.reason }
      : panorama.ok
        ? { ok: true, panoramaVideoId: panorama.panoramaVideoId }
        : { ok: false, error: panorama.error },
  });
}
