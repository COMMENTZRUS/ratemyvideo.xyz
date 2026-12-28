import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { checkVideoAccess, getVideoById } from "@/lib/db/repositories";
import { privateUnlockCookieName } from "@/lib/rmv/accessCodes.js";
import {
  getBunnyStreamConfig,
  getR2Config,
  signBunnyPlaybackUrl,
  signR2PresignedUrl,
  verifyPrivateMediaToken,
} from "@/lib/media/storage.js";

/**
 * GET /api/videos/[id]/media?token=...
 * Signed playback gate for private uploads. Validates either a short-lived HMAC token
 * minted after access verification or the caller's own session / unlock cookie, then
 * redirects to a short-lived signed upstream URL (R2/Bunny) or Blob URL with no-store headers.
 */
export async function GET(req, context) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_media"), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { id } = await context.params;
  const video = await getVideoById(id);
  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const token = req.nextUrl.searchParams.get("token") || "";
  let allowed = verifyPrivateMediaToken(token, video.id);

  if (!allowed) {
    const session = await getSession();
    const isAdmin = isRmvAdmin(session?.privyUserId);
    const jar = await cookies();
    const unlockCookieValue = jar.get(privateUnlockCookieName(video.id))?.value || "";
    const access = await checkVideoAccess({
      video,
      userId: session?.userId || "",
      isAdmin,
      unlockCookieValue,
    });
    allowed = Boolean(access.allowed);
  }

  if (!allowed) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const storageKey = String(video.storage_key || video.storageKey || "").trim();
  const rawUrl = String(video.stream_url || video.streamUrl || video.blob_url || video.blobUrl || "").trim();
  if (!rawUrl) {
    return NextResponse.json({ error: "Media unavailable" }, { status: 404 });
  }

  let targetUrl = rawUrl;
  const bunny = getBunnyStreamConfig();
  if (bunny && storageKey.startsWith("bunny:")) {
    const guid = storageKey.slice("bunny:".length).split("/")[0];
    if (guid) {
      targetUrl = signBunnyPlaybackUrl({ path: `/${guid}/playlist.m3u8`, expiresInSeconds: 1800, config: bunny });
    }
  } else {
    const r2 = getR2Config();
    if (r2 && storageKey && rawUrl.includes(r2.publicBaseUrl || r2.endpointHost)) {
      targetUrl = signR2PresignedUrl({ method: "GET", storageKey, expiresInSeconds: 1800, config: r2 });
    }
  }

  return NextResponse.redirect(targetUrl, {
    status: 302,
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
