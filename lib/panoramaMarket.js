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
  if (!assetUrl) return "";
  if (/^https?:\/\//i.test(assetUrl)) return assetUrl;
  const base = String(process.env.NEXT_PUBLIC_PANORAMA_ASSET_ORIGIN || "")
    .trim()
    .replace(/\/$/, "");
  const path = assetUrl.startsWith("/") ? assetUrl : `/${assetUrl}`;
  return base ? `${base}${path}` : assetUrl;
}

function stableStringify(obj) {
  const keys = Object.keys(obj).sort();
  const acc = {};
  for (const k of keys) acc[k] = obj[k];
  return JSON.stringify(acc);
}

async function mockPublisherSignatureHex(canonical) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`panorama:mock-sig:v1:${canonical}`));
  const h = Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `0x${(h + h).slice(0, 128)}`;
}

export async function fetchPanoramaDisplayAd(args) {
  const base = getPanoramaMarketApi();
  if (!base) return null;
  const params = new URLSearchParams({
    placementId: args.placementId,
    publisherId: args.publisherId,
  });
  if (args.adType) params.set("adType", args.adType);
  const key = process.env.NEXT_PUBLIC_PANORAMA_DISPLAY_ADS_KEY;
  const headers = {};
  if (key) headers["X-Panorama-Display-Key"] = key;

  try {
    const res = await fetch(`${base}/v1/display/ads?${params.toString()}`, { headers });
    if (res.status === 204 || !res.ok) return null;
    const json = await res.json();
    return json?.data?.creative?.assetUrl ? json.data : null;
  } catch {
    return null;
  }
}

export async function emitPanoramaImpression(args) {
  const base = getPanoramaMarketApi();
  if (!base) return { ok: false, status: 0 };

  const adType = args.adType || "static";
  const correlationId = args.correlationId || args.decisionId || crypto.randomUUID();
  const eventId = `evt_rmv_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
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
  const signature = await mockPublisherSignatureHex(canonical);

  try {
    const res = await fetch(`${base}/ingest/impression`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-ecosystem-correlation-id": correlationId,
      },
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
    const res = await fetch(`${base}/v1/creator-videos/${encodeURIComponent(videoId)}/playback`);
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
