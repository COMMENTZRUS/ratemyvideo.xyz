import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  canonicalYouTubeWatchUrl,
  extractYouTubeVideoId,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
} from "@/lib/videoSource";

export async function GET(req) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_yt_meta"), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const rawUrl = req.nextUrl?.searchParams?.get("url") || "";
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) {
    return NextResponse.json(
      { error: "Enter a valid YouTube link (youtube.com/watch?v=..., youtu.be/..., or youtube.com/shorts/...)." },
      { status: 400 },
    );
  }

  const canonicalUrl = canonicalYouTubeWatchUrl(videoId);
  let title = "";
  let authorName = "";

  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`;
    const res = await fetch(oembedUrl, {
      signal: AbortSignal.timeout(5000),
      headers: { Accept: "application/json" },
    });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json && typeof json.title === "string") {
        title = json.title.trim().slice(0, 140);
      }
      if (json && typeof json.author_name === "string") {
        authorName = json.author_name.trim().slice(0, 100);
      }
    }
  } catch {
    // Non-fatal: embed still works even if YouTube oEmbed times out
  }

  return NextResponse.json({
    ok: true,
    videoId,
    canonicalUrl,
    embedUrl: youtubeEmbedUrl(videoId),
    thumbnailUrl: youtubeThumbnailUrl(videoId),
    title,
    authorName,
  });
}
