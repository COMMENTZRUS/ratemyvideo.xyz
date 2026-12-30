import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { getVideoForUser, updateVideoPanoramaId } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { isSafeVideoBlobUrl, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";

const bodySchema = z.object({
  videoId: z.string().min(1),
  title: z.string().trim().min(1).max(500),
  filename: z.string().max(255).optional(),
  mimeType: z.string().max(120).optional().default("video/mp4"),
  dataBase64: z.string().max(6_000_000).optional(),
  blobUrl: z.string().max(4000).optional(),
});

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_panorama_reg", session.userId), 20, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsedRes = await parseJsonBody(req, bodySchema);
  if (!parsedRes.ok) return parsedRes.response;
  const parsed = parsedRes.data;

  if (parsed.blobUrl && !isSafeVideoBlobUrl(parsed.blobUrl)) {
    return NextResponse.json({ error: "blobUrl must be a valid https:// URL" }, { status: 400 });
  }

  const video = await getVideoForUser(parsed.videoId, session.userId);
  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const visibility =
    video.visibility || (video.is_public || video.isPublic ? "public" : "private");
  const requireAccessCode = Boolean(video.require_access_code || video.requireAccessCode);
  if (visibility === "private" || requireAccessCode) {
    return NextResponse.json(
      { error: "Private or access-code-gated videos cannot be registered to Panorama." },
      { status: 400 },
    );
  }

  const existingPanoramaId = String(video.panorama_video_id || video.panoramaVideoId || "").trim();
  const sourceUrl = parsed.blobUrl || video.blob_url || video.blobUrl || "";

  const result = await uploadAndRegisterPanoramaVideo({
    rmvVideoId: parsed.videoId,
    existingPanoramaId,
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
    return NextResponse.json(
      { error: result.error || "Panorama registration failed" },
      { status: 502 },
    );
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
