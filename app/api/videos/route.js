import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createVideo, listVideosForUser, updateVideoPanoramaId } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { isSafeVideoBlobUrl, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { canonicalYouTubeWatchUrl, extractYouTubeVideoId } from "@/lib/videoSource";
import {
  getBunnyStreamConfig,
  getR2Config,
  isOwnedStorageUrl,
  resolvePlaybackMediaUrl,
  resolveThumbnailMediaUrl,
  verifyUploadReceipt,
} from "@/lib/media/storage.js";

const postSchema = z.object({
  storageKey: z.string().trim().max(300).optional().default(""),
  blobUrl: z.string().trim().max(4000).optional().default(""),
  streamUrl: z.string().trim().max(4000).optional().default(""),
  thumbnailUrl: z.string().trim().max(4000).optional().default(""),
  uploadReceipt: z.string().trim().max(2000).optional().default(""),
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
  const videos = rows.map((row) => {
    const isPublicVideo = Boolean(row.is_public || row.isPublic);
    const visibility = row.visibility || (isPublicVideo ? "public" : "private");
    const isPrivate = visibility === "private" || !isPublicVideo;
    const playbackUrl = resolvePlaybackMediaUrl(row, {
      isPrivate,
      ownerUserId: session.userId,
    });
    const thumbnailUrl = resolveThumbnailMediaUrl(row);
    const resolvedBlobUrl = playbackUrl || row.blob_url || row.blobUrl || "";
    const resolvedStreamUrl = isPrivate
      ? playbackUrl
      : row.stream_url || row.streamUrl
        ? playbackUrl || row.stream_url || row.streamUrl
        : "";
    return {
      ...row,
      blob_url: resolvedBlobUrl,
      blobUrl: resolvedBlobUrl,
      stream_url: resolvedStreamUrl,
      streamUrl: resolvedStreamUrl,
      ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl, thumbnailUrl } : {}),
    };
  });
  return NextResponse.json(
    { videos },
    { headers: { "Cache-Control": "private, no-store" } },
  );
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

  const visibility =
    body.visibility === "public" && !body.requireAccessCode ? "public" : "private";
  const requireAccessCode = visibility === "private" ? Boolean(body.requireAccessCode) : false;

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
    finalStreamUrl = "";
    finalThumbnailUrl = "";
  } else {
    if (
      !finalStorageKey ||
      finalStorageKey.includes("..") ||
      finalStorageKey.includes("\\") ||
      finalStorageKey.includes("\0")
    ) {
      return NextResponse.json({ error: "Invalid storageKey for current user" }, { status: 400 });
    }

    if (finalStorageKey.startsWith("bunny:")) {
      const bunny = getBunnyStreamConfig();
      if (!bunny) {
        return NextResponse.json({ error: "Bunny Stream storage is not configured" }, { status: 400 });
      }
      const parts = finalStorageKey.slice("bunny:".length).split("/");
      const videoGuid = parts[0] || "";
      const keyOwner = parts[1] || "";
      if (
        parts.length !== 2 ||
        keyOwner !== session.userId ||
        !/^[a-zA-Z0-9_-]{4,128}$/.test(videoGuid)
      ) {
        return NextResponse.json({ error: "Invalid Bunny Stream storageKey" }, { status: 400 });
      }
      // Require signed uploadReceipt binding (userId, videoGuid, storageKey) to prevent GUID hijacking
      const receipt = verifyUploadReceipt(body.uploadReceipt, session.userId);
      if (
        !receipt ||
        receipt.provider !== "bunny-stream" ||
        receipt.storageKey !== finalStorageKey ||
        receipt.videoGuid !== videoGuid
      ) {
        return NextResponse.json(
          { error: "Valid signed uploadReceipt is required for Bunny Stream uploads" },
          { status: 400 },
        );
      }
      finalBlobUrl = `https://${bunny.cdnHostname}/${videoGuid}/playlist.m3u8`;
      finalStreamUrl = finalBlobUrl;
      finalThumbnailUrl = `https://${bunny.cdnHostname}/${videoGuid}/thumbnail.jpg`;
    } else {
      if (!finalStorageKey.startsWith(expectedPrefix)) {
        return NextResponse.json({ error: "Invalid storageKey for current user" }, { status: 400 });
      }
      const receipt = body.uploadReceipt
        ? verifyUploadReceipt(body.uploadReceipt, session.userId)
        : null;
      if (body.uploadReceipt && (!receipt || receipt.storageKey !== finalStorageKey)) {
        return NextResponse.json({ error: "Invalid or expired uploadReceipt" }, { status: 400 });
      }

      const r2 = getR2Config();
      if (!finalBlobUrl && receipt?.provider === "r2" && r2) {
        finalBlobUrl =
          visibility === "public" && r2.publicBaseUrl
            ? `${r2.publicBaseUrl}/${finalStorageKey}`
            : `https://${r2.endpointHost}/${r2.bucket}/${finalStorageKey}`;
      }

      if (finalBlobUrl) {
        if (!isSafeVideoBlobUrl(finalBlobUrl) || !isOwnedStorageUrl(finalBlobUrl, session.userId, { r2 })) {
          return NextResponse.json(
            { error: "blobUrl must belong to your configured media storage path" },
            { status: 400 },
          );
        }
      }
      if (finalStreamUrl) {
        if (!isSafeVideoBlobUrl(finalStreamUrl) || !isOwnedStorageUrl(finalStreamUrl, session.userId, { r2 })) {
          return NextResponse.json(
            { error: "streamUrl must belong to your configured media storage path" },
            { status: 400 },
          );
        }
      }
      if (finalThumbnailUrl) {
        if (
          !isSafeVideoBlobUrl(finalThumbnailUrl) ||
          !isOwnedStorageUrl(finalThumbnailUrl, session.userId, { r2 })
        ) {
          return NextResponse.json(
            { error: "thumbnailUrl must belong to your configured media storage path" },
            { status: 400 },
          );
        }
      }
    }
  }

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
