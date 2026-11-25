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
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return ""; // reject javascript:, data:, etc.
  const base = String(process.env.NEXT_PUBLIC_PANORAMA_ASSET_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  const path = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return base ? `${base}${path}` : path;
}

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

function randomId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

async function clientTelemetryDigestHex(canonical) {
  if (!globalThis.crypto?.subtle) {
    return `0x${"0".repeat(128)}`;
  }
  const buf = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`panorama:mock-sig:v1:${canonical}`),
  );
  const h = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `0x${(h + h).slice(0, 128)}`;
}

export async function emitPanoramaImpression(args) {
  const base = getPanoramaMarketApi();
  if (!base) return { ok: false, status: 0 };

  const adType = args.adType || "static";
  const correlationId = args.correlationId || args.decisionId || randomId();
  const eventId = `evt_rmv_${randomId().replace(/-/g, "").slice(0, 16)}`;
  const surface = adType === "video" ? "video" : "display";
  const payload = {
    eventId,
    placementId: args.placementId,
    campaignId: args.campaignId,
    creativeId: args.creativeId,
    decisionId: args.decisionId,
    schemaVersion: PANORAMA_INGEST_SCHEMA_VERSION,
    adType,
    correlationId,
    publisherId: args.publisherId,
    surface,
    ctx: {
      source: "ratemyvideo",
      ...(args.context || {}),
    },
    ...(args.viewerKey ? { viewerKey: args.viewerKey } : {}),
  };
  const canonical = stableStringify(payload);
  const signature = await clientTelemetryDigestHex(canonical);

  try {
    const res = await fetch(`${base}/ingest/impression`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-ecosystem-correlation-id": correlationId,
      },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ ...payload, signature }),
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
    viewerKey: args.viewerKey,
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
