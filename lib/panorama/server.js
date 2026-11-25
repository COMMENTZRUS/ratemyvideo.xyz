function panoramaBaseUrl() {
  return String(process.env.PANORAMA_API_BASE_URL || process.env.NEXT_PUBLIC_PANORAMA_MARKET_API || "")
    .trim()
    .replace(/\/$/, "");
}

export function hasPanoramaServerConfig() {
  return Boolean(panoramaBaseUrl() && process.env.PANORAMA_API_KEY);
}

function authHeaders() {
  const apiKey = String(process.env.PANORAMA_API_KEY || "").trim();
  if (!apiKey) return {};
  return {
    Authorization: `Bearer ${apiKey}`,
  };
}

async function panoramaFetch(path, init = {}) {
  const base = panoramaBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...authHeaders(),
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      return { error: err?.error || `Panorama API ${res.status}`, status: res.status };
    }
    return res.json();
  } catch (e) {
    return { error: e?.message || "Panorama request failed" };
  }
}

export function getPanoramaCreatorId() {
  return String(
    process.env.PANORAMA_CREATOR_ID || process.env.NEXT_PUBLIC_PANORAMA_PUBLISHER_ID || "pub_ratemyvideo",
  ).trim();
}

export function getPanoramaPlacementId() {
  return String(
    process.env.PANORAMA_PLACEMENT_ID || process.env.NEXT_PUBLIC_PANORAMA_PLACEMENT_ID || "demo-video-preroll-rmv",
  ).trim();
}

/**
 * Upload binary to Panorama market storage (optional — falls back to external blob URL).
 */
export async function uploadVideoToPanorama({ filename, mimeType, dataBase64 }) {
  return panoramaFetch("/v1/creator-videos/upload", {
    method: "POST",
    body: JSON.stringify({ filename, mimeType, dataBase64 }),
  });
}

/**
 * Register or update a creator video in Panorama with ratemyvideo external id.
 */
export async function registerPanoramaCreatorVideo({
  rmvVideoId,
  title,
  sourceUrl,
  mimeType = "video/mp4",
  panoramaVideoId = "",
}) {
  if (!hasPanoramaServerConfig()) {
    return { skipped: true, reason: "Panorama API not configured" };
  }

  const creatorId = getPanoramaCreatorId();
  const placementId = getPanoramaPlacementId();
  const sources = [{ src: sourceUrl, type: mimeType || "video/mp4" }];
  const externalIds = { ratemyvideo: rmvVideoId };

  if (panoramaVideoId) {
    const patch = await panoramaFetch(`/v1/creator-videos/${encodeURIComponent(panoramaVideoId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        creatorId,
        title,
        sources,
        status: "published",
        placementId,
        externalIds,
      }),
    });
    if (!patch || patch.error) {
      return { ok: false, error: patch?.error || "Panorama update failed" };
    }
    return { ok: true, panoramaVideoId, data: patch.data || null };
  }

  const created = await panoramaFetch("/v1/creator-videos", {
    method: "POST",
    body: JSON.stringify({
      creatorId,
      title,
      sources,
      status: "published",
      placementId,
      externalIds,
    }),
  });
  if (!created || created.error) {
    return { ok: false, error: created?.error || "Panorama creation failed" };
  }
  const id = String(created?.data?.id || "").trim();
  if (!id) {
    return { ok: false, error: "Panorama returned no creator video ID" };
  }
  return { ok: true, panoramaVideoId: id, data: created.data };
}

/**
 * Full upload path: optionally send file bytes to Panorama, then register or update creator video.
 */
export async function uploadAndRegisterPanoramaVideo({
  rmvVideoId,
  existingPanoramaId = "",
  title,
  filename,
  mimeType,
  dataBase64,
  fallbackSourceUrl = "",
}) {
  if (!hasPanoramaServerConfig()) {
    return { skipped: true, reason: "Panorama API not configured" };
  }

  let sourceUrl = fallbackSourceUrl;
  let sourceType = mimeType || "video/mp4";
  let uploadWarning = "";

  if (dataBase64) {
    const uploaded = await uploadVideoToPanorama({ filename, mimeType: sourceType, dataBase64 });
    if (uploaded?.data?.assetUrl) {
      sourceUrl = uploaded.data.assetUrl;
      sourceType = uploaded.data.mimeType || sourceType;
    } else if (!sourceUrl) {
      return { ok: false, error: uploaded?.error || "Panorama upload failed" };
    } else {
      uploadWarning = uploaded?.error || "Direct upload fell back to Blob URL";
    }
  }

  if (!sourceUrl) {
    return { ok: false, error: "No video source URL" };
  }

  const reg = await registerPanoramaCreatorVideo({
    rmvVideoId,
    title,
    sourceUrl,
    mimeType: sourceType,
    panoramaVideoId: existingPanoramaId,
  });
  return uploadWarning ? { ...reg, warning: uploadWarning } : reg;
}
