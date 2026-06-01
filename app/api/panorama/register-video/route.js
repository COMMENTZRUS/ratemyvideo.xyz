import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { getVideoForUser, updateVideoPanoramaId } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimit } from "@/lib/security/rateLimit";

const bodySchema = z.object({
  videoId: z.string().min(1),
  title: z.string().min(1).max(500),
  filename: z.string().optional(),
  mimeType: z.string().optional().default("video/mp4"),
  dataBase64: z.string().optional(),
  blobUrl: z.string().optional(),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_panorama_reg:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = bodySchema.parse(await req.json());
  const video = await getVideoForUser(parsed.videoId, session.userId);
  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const existingPanoramaId = String(video.panorama_video_id || video.panoramaVideoId || "").trim();
  const sourceUrl = parsed.blobUrl || video.blob_url || video.blobUrl || "";

  const result = await uploadAndRegisterPanoramaVideo({
    rmvVideoId: parsed.videoId,
    title: parsed.title,
    filename: parsed.filename || "upload.mp4",
    mimeType: parsed.mimeType,
    dataBase64: parsed.dataBase64,
    fallbackSourceUrl: sourceUrl,
  });

  if (result.skipped) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: result.reason,
      panoramaVideoId: existingPanoramaId || null,
    });
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error || "Panorama registration failed" }, { status: 502 });
  }

  const panoramaVideoId = result.panoramaVideoId || existingPanoramaId;
  if (panoramaVideoId) {
    await updateVideoPanoramaId(parsed.videoId, session.userId, panoramaVideoId);
  }

  return NextResponse.json({
    ok: true,
    panoramaVideoId,
    data: result.data || null,
  });
}
