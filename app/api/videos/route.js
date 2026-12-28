import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createVideo, listVideosForUser, updateVideoPanoramaId } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { isSafeVideoBlobUrl, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { canonicalYouTubeWatchUrl, extractYouTubeVideoId } from "@/lib/videoSource";

const postSchema = z.object({
  storageKey: z.string().trim().max(300).optional().default(""),
  blobUrl: z.string().trim().max(4000).optional().default(""),
  streamUrl: z.string().trim().max(4000).optional().default(""),
  thumbnailUrl: z.string().trim().max(4000).optional().default(""),
  youtubeUrl: z.string().trim().max(500).optional().default(""),
  title: z.string().trim().min(1, "Video title is required").max(500),
  description: z.string().max(5000).optional().default(""),
  visibility: z.enum(["public", "private"]).optional().default("private"),
  requireAccessCode: z.boolean().optional().default(false),
  mimeType: z.string().max(120).optional().default("video/mp4"),
  filename: z.string().max(255).optional(),
  dataBase64: z.string().max(6_000_000).optional(),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_videos_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const rows = await listVideosForUser(session.userId);
  return NextResponse.json({ videos: rows });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_videos_post", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const expectedPrefix = `rmv/${session.userId}/`;
  let finalStorageKey = body.storageKey;
  let finalBlobUrl = body.blobUrl;
  let finalStreamUrl = body.streamUrl || "";
  let finalThumbnailUrl = body.thumbnailUrl || "";
  let isYouTube = false;

  if (body.youtubeUrl) {
    const ytId = extractYouTubeVideoId(body.youtubeUrl);
    if (!ytId) {
      return NextResponse.json(
        { error: "Invalid YouTube link. Use a youtube.com/watch, youtu.be, or Shorts URL." },
        { status: 400 },
      );
    }
    isYouTube = true;
    finalStorageKey = `${expectedPrefix}youtube/${ytId}-${Date.now()}`;
    finalBlobUrl = canonicalYouTubeWatchUrl(ytId);
  } else {
    const isBunnyKey =
      finalStorageKey.startsWith("bunny:") && finalStorageKey.endsWith(`/${session.userId}`);
    // Ensure storageKey belongs to this user
    if (
      !finalStorageKey ||
      (!finalStorageKey.startsWith(expectedPrefix) && !isBunnyKey) ||
      finalStorageKey.includes("..")
    ) {
      return NextResponse.json({ error: "Invalid storageKey for current user" }, { status: 400 });
    }
    if (finalBlobUrl && !isSafeVideoBlobUrl(finalBlobUrl)) {
      return NextResponse.json({ error: "blobUrl must be a valid https:// URL" }, { status: 400 });
    }
    if (finalStreamUrl && !isSafeVideoBlobUrl(finalStreamUrl)) {
      return NextResponse.json({ error: "streamUrl must be a valid https:// URL" }, { status: 400 });
    }
    if (finalThumbnailUrl && !isSafeVideoBlobUrl(finalThumbnailUrl)) {
      return NextResponse.json({ error: "thumbnailUrl must be a valid https:// URL" }, { status: 400 });
    }
  }

  const visibility =
    body.visibility === "public" && !body.requireAccessCode ? "public" : "private";
  const requireAccessCode = visibility === "private" ? Boolean(body.requireAccessCode) : false;

  let video = await createVideo({
    userId: session.userId,
    storageKey: finalStorageKey,
    blobUrl: finalBlobUrl,
    streamUrl: finalStreamUrl,
    thumbnailUrl: finalThumbnailUrl,
    title: body.title,
    description: body.description,
    visibility,
    requireAccessCode,
  });

  // Never auto-publish private or code-gated videos to Panorama's public playback API
  const allowPanorama = visibility === "public" && !requireAccessCode;
  const panorama = isYouTube
    ? { ok: false, skipped: true, reason: "youtube_embed" }
    : !allowPanorama
      ? { ok: false, skipped: true, reason: "private_video" }
      : await uploadAndRegisterPanoramaVideo({
          rmvVideoId: video.id,
          title: body.title,
          filename: body.filename || "upload.mp4",
          mimeType: body.mimeType,
          dataBase64: body.dataBase64,
          fallbackSourceUrl: finalBlobUrl || "",
        });

  if (panorama.ok && panorama.panoramaVideoId) {
    const updated = await updateVideoPanoramaId(video.id, session.userId, panorama.panoramaVideoId);
    if (updated) video = updated;
  }

  return NextResponse.json(
    {
      video,
      panorama: panorama.skipped
        ? { skipped: true, reason: panorama.reason }
        : panorama.ok
          ? { ok: true, panoramaVideoId: panorama.panoramaVideoId }
          : { ok: false, error: panorama.error },
    },
    { status: 201 },
  );
}
