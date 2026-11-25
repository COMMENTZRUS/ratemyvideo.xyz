import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createVideo, listVideosForUser, updateVideoPanoramaId } from "@/lib/db/repositories";
import { uploadAndRegisterPanoramaVideo } from "@/lib/panorama/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { isSafeVideoBlobUrl, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";

const postSchema = z.object({
  storageKey: z.string().trim().min(1).max(300),
  blobUrl: z.string().trim().max(4000).optional().default(""),
  title: z.string().trim().min(1, "Video title is required").max(500),
  description: z.string().max(5000).optional().default(""),
  mimeType: z.string().max(120).optional().default("video/mp4"),
  filename: z.string().max(255).optional(),
  dataBase64: z.string().max(6_000_000).optional(),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_videos_get", session.userId), 120, 60_000)) {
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
  if (!checkRateLimit(rateLimitKey(req, "rmv_videos_post", session.userId), 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  // Ensure storageKey belongs to this user
  const expectedPrefix = `rmv/${session.userId}/`;
  if (!body.storageKey.startsWith(expectedPrefix) || body.storageKey.includes("..")) {
    return NextResponse.json({ error: "Invalid storageKey for current user" }, { status: 400 });
  }
  if (body.blobUrl && !isSafeVideoBlobUrl(body.blobUrl)) {
    return NextResponse.json({ error: "blobUrl must be a valid https:// URL" }, { status: 400 });
  }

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
