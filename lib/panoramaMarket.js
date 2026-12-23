export const PANORAMA_INGEST_SCHEMA_VERSION = 1;

export function getPanoramaMarketApi() {
  const raw = process.env.NEXT_PUBLIC_PANORAMA_MARKET_API || "";
  return String(raw).trim().replace(/\/$/, "");
}

export function getPanoramaPublisherId() {
  return String(process.env.NEXT_PUBLIC_PANORAMA_PUBLISHER_ID || "pub_ratemyvideo").trim();
}

export function getPanoramaPlacementId() {
  return String(process.env.NEXT_PUBLIC_PANORAMA_PLACEMENT_ID || "demo-video-preroll-rmv").trim();
}

export function resolvePanoramaAssetUrl(assetUrl) {
  if (!assetUrl || typeof assetUrl !== "string") return "";
  const trimmed = assetUrl.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("//") || trimmed.startsWith("\\\\")) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return ""; // reject javascript:, data:, etc.
  const base = String(process.env.NEXT_PUBLIC_PANORAMA_ASSET_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  if (path.startsWith("//")) return "";
  return base ? `${base}${path}` : path;
}

/**
 * Emit ad impression / video milestone via our server-side proxy (/api/panorama/impression),
 * so publisher credentials and signatures stay strictly on the server.
 */
export async function emitPanoramaImpression(args) {
  if (!args?.creativeId) return { ok: false, status: 0 };
  try {
    const res = await fetch("/api/panorama/impression", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({
        placementId: args.placementId || getPanoramaPlacementId(),
        publisherId: args.publisherId || getPanoramaPublisherId(),
        campaignId: args.campaignId || "",
        creativeId: args.creativeId,
        decisionId: args.decisionId,
        adType: args.adType || "video",
        correlationId: args.correlationId,
        context: args.context || {},
      }),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export async function fetchVideoPlayback(videoId) {
  const base = getPanoramaMarketApi();
  if (!base || !videoId) return null;
  try {
    const res = await fetch(`${base}/v1/creator-videos/${encodeURIComponent(videoId)}/playback`, {
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.sources?.length ? json.data : null;
  } catch {
    return null;
  }
}

export async function fetchVideoPlaybackByRmvId(rmvVideoId) {
  const base = getPanoramaMarketApi();
  if (!base || !rmvVideoId) return null;
  try {
    const res = await fetch(
      `${base}/v1/creator-videos/by-external/ratemyvideo/${encodeURIComponent(rmvVideoId)}/playback`,
      { signal: AbortSignal.timeout(8_000) },
    );
    if (!res.ok) return null;
    const json = await res.json();
    return json?.data?.sources?.length ? json.data : null;
  } catch {
    return null;
  }
}

export async function emitPanoramaVideoMilestone(args) {
  return emitPanoramaImpression({
    placementId: args.placementId,
    publisherId: args.publisherId,
    campaignId: args.campaignId,
    creativeId: args.creativeId,
    decisionId: args.correlationId || args.slotId,
    adType: "video",
    correlationId: args.correlationId,
    context: {
      source: "ratemyvideo-creator-video",
      milestone: args.milestone,
      creatorVideoId: args.videoId,
      slotId: args.slotId,
      slotType: args.slotType,
      ...(args.context || {}),
    },
  });
}

export function pickPanoramaPlaybackId(videoRow) {
  if (!videoRow) return "";
  return String(videoRow.panorama_video_id || videoRow.panoramaVideoId || "").trim();
}

export function pickRmvVideoIdForPlayback(videoRow) {
  if (!videoRow) return "";
  return String(videoRow.video_id || videoRow.videoId || videoRow.id || "").trim();
}
