import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { del } from "@vercel/blob";

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key, data) {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3KeyPath(key) {
  return String(key || "")
    .split("/")
    .map((seg) => encodeRfc3986(seg))
    .join("/");
}

function formatAmzDate(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

/** Bunny Stream configuration (video offload: free HLS transcoding + auto thumbnails + $0.01/GB egress). */
export function getBunnyStreamConfig() {
  const libraryId = String(process.env.BUNNY_STREAM_LIBRARY_ID || "").trim();
  const apiKey = String(process.env.BUNNY_STREAM_API_KEY || "").trim();
  const cdnHostname = String(process.env.BUNNY_STREAM_CDN_HOSTNAME || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
  const tokenAuthKey = String(process.env.BUNNY_STREAM_TOKEN_AUTH_KEY || "").trim();
  if (!libraryId || !apiKey || !cdnHostname) return null;
  return { libraryId, apiKey, cdnHostname, tokenAuthKey };
}

/** Cloudflare R2 configuration ($0 egress object storage). */
export function getR2Config() {
  const accountId = String(process.env.R2_ACCOUNT_ID || "").trim();
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || "").trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || "").trim();
  const bucket = String(process.env.R2_BUCKET || "").trim();
  const publicBaseUrl = String(process.env.R2_PUBLIC_BASE_URL || "")
    .trim()
    .replace(/\/+$/, "");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucket,
    publicBaseUrl,
    endpointHost: `${accountId}.r2.cloudflarestorage.com`,
  };
}

/** Signs an AWS SigV4 presigned URL for Cloudflare R2 (PUT or GET or DELETE). */
export function signR2PresignedUrl({
  method = "PUT",
  storageKey,
  expiresInSeconds = 900,
  config = getR2Config(),
  now = new Date(),
}) {
  if (!config) return "";
  const cleanMethod = String(method || "GET").toUpperCase();
  const expires = Math.max(60, Math.min(604_800, Math.floor(Number(expiresInSeconds) || 900)));
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${encodeRfc3986(config.bucket)}/${encodeS3KeyPath(storageKey)}`;

  const queryParams = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", "host"],
  ].sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
  const canonicalHeaders = `host:${config.endpointHost}\n`;
  const canonicalRequest = [
    cleanMethod,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    "host",
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, "auto");
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  return `https://${config.endpointHost}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** Signs a Bunny CDN token-authenticated URL for private video playback. */
export function signBunnyPlaybackUrl({
  path,
  expiresInSeconds = 3600,
  config = getBunnyStreamConfig(),
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!config) return "";
  const cleanPath = String(path || "").startsWith("/") ? String(path) : `/${String(path || "")}`;
  const baseUrl = `https://${config.cdnHostname}${cleanPath}`;
  if (!config.tokenAuthKey) return baseUrl;
  const expires = nowSec + Math.max(60, Math.floor(Number(expiresInSeconds) || 3600));
  const raw = `${config.tokenAuthKey}${cleanPath}${expires}`;
  const token = createHash("sha256")
    .update(raw, "utf8")
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
  return `${baseUrl}?token=${encodeURIComponent(token)}&expires=${expires}`;
}

/** Creates a Bunny Stream video object and returns direct TUS upload auth + HLS/thumbnail URLs. */
export async function createBunnyStreamUpload({
  title = "Untitled video",
  expiresInSeconds = 3600,
  config = getBunnyStreamConfig(),
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!config) return null;
  const createRes = await fetchImpl(
    `https://video.bunnycdn.com/library/${encodeURIComponent(config.libraryId)}/videos`,
    {
      method: "POST",
      headers: {
        AccessKey: config.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ title: String(title || "Untitled video").slice(0, 200) }),
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(10_000) : undefined,
    },
  );
  if (!createRes.ok) {
    throw new Error(`Bunny Stream create video failed (HTTP ${createRes.status})`);
  }
  const created = await createRes.json();
  const videoGuid = String(created?.guid || "").trim();
  if (!videoGuid) {
    throw new Error("Bunny Stream did not return a video GUID");
  }
  const authExpire = Math.floor(Date.now() / 1000) + Math.max(300, expiresInSeconds);
  const authSignature = sha256Hex(`${config.libraryId}${config.apiKey}${authExpire}${videoGuid}`);
  return {
    provider: "bunny-stream",
    videoGuid,
    libraryId: config.libraryId,
    tusEndpoint: "https://video.bunnycdn.com/tusupload",
    authSignature,
    authExpire,
    playbackUrl: `https://${config.cdnHostname}/${videoGuid}/playlist.m3u8`,
    thumbnailUrl: `https://${config.cdnHostname}/${videoGuid}/thumbnail.jpg`,
  };
}

function getMediaSigningSecret() {
  return String(process.env.SESSION_SECRET || process.env.MEDIA_SIGNING_SECRET || "rmv-dev-media-sign").trim();
}

/** Generates a short-lived HMAC-signed token for private media access via `/api/videos/[id]/media`. */
export function signPrivateMediaToken({ videoId, expiresInSeconds = 1800, nowSec = Math.floor(Date.now() / 1000) }) {
  const exp = nowSec + Math.max(60, Math.min(86_400, Math.floor(Number(expiresInSeconds) || 1800)));
  const payload = `${String(videoId || "").trim()}:${exp}`;
  const sig = createHmac("sha256", getMediaSigningSecret()).update(payload, "utf8").digest("base64url");
  return `${exp}.${sig}`;
}

export function verifyPrivateMediaToken(token, videoId, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < nowSec) return false;
  const expected = createHmac("sha256", getMediaSigningSecret())
    .update(`${String(videoId || "").trim()}:${exp}`, "utf8")
    .digest("base64url");
  const a = Buffer.from(parts[1], "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Resolves the safe playback URL for a video record.
 * Private videos hosted on R2/Bunny/Blob always receive a short-lived signed URL instead of raw unsigned URLs.
 */
export function resolvePlaybackMediaUrl(video, { isPrivate = false, expiresInSeconds = 1800 } = {}) {
  const rawUrl = String(video?.stream_url || video?.streamUrl || video?.blob_url || video?.blobUrl || "").trim();
  if (!rawUrl) return "";
  if (!isPrivate) return rawUrl;

  const storageKey = String(video?.storage_key || video?.storageKey || "").trim();
  // 1. Private Bunny Stream video -> Bunny CDN token-signed URL
  const bunny = getBunnyStreamConfig();
  if (bunny && storageKey.startsWith("bunny:")) {
    const guid = storageKey.slice("bunny:".length).split("/")[0];
    if (guid) {
      return signBunnyPlaybackUrl({ path: `/${guid}/playlist.m3u8`, expiresInSeconds, config: bunny });
    }
  }
  // 2. Private Cloudflare R2 object -> SigV4 presigned GET URL
  const r2 = getR2Config();
  if (r2 && storageKey && !storageKey.includes("/youtube/") && rawUrl.includes(r2.publicBaseUrl || r2.endpointHost)) {
    return signR2PresignedUrl({ method: "GET", storageKey, expiresInSeconds, config: r2 });
  }
  // 3. Fallback (e.g. Vercel Blob private upload): route through signed `/api/videos/[id]/media`
  if (video?.id && !/youtube\.com|youtu\.be/i.test(rawUrl)) {
    const token = signPrivateMediaToken({ videoId: video.id, expiresInSeconds });
    return `/api/videos/${encodeURIComponent(video.id)}/media?token=${encodeURIComponent(token)}`;
  }
  return rawUrl;
}

/**
 * Deletes the underlying media object (Bunny Stream, Cloudflare R2, or Vercel Blob)
 * when a creator deletes a video. Never throws so DB deletion stays authoritative.
 */
export async function deleteMediaObject(
  { storageKey = "", blobUrl = "", streamUrl = "" } = {},
  { fetchImpl = globalThis.fetch, blobDel = del } = {},
) {
  const key = String(storageKey || "").trim();
  const urls = [String(blobUrl || "").trim(), String(streamUrl || "").trim()].filter(Boolean);
  if (!key && urls.length === 0) return { ok: true, skipped: true };
  if (key.includes("/youtube/") || urls.some((u) => /youtube\.com|youtu\.be/i.test(u))) {
    return { ok: true, skipped: true, reason: "youtube" };
  }

  const deleted = [];
  try {
    // 1. Bunny Stream video deletion
    const bunny = getBunnyStreamConfig();
    if (bunny && key.startsWith("bunny:")) {
      const guid = key.slice("bunny:".length).split("/")[0];
      if (guid) {
        const res = await fetchImpl(
          `https://video.bunnycdn.com/library/${encodeURIComponent(bunny.libraryId)}/videos/${encodeURIComponent(guid)}`,
          {
            method: "DELETE",
            headers: { AccessKey: bunny.apiKey },
            signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(8_000) : undefined,
          },
        );
        if (res.ok || res.status === 404) deleted.push(`bunny:${guid}`);
      }
      return { ok: true, deleted };
    }

    // 2. Cloudflare R2 deletion
    const r2 = getR2Config();
    if (
      r2 &&
      key &&
      urls.some((u) => (r2.publicBaseUrl && u.startsWith(r2.publicBaseUrl)) || u.includes(r2.endpointHost))
    ) {
      const deleteUrl = signR2PresignedUrl({ method: "DELETE", storageKey: key, expiresInSeconds: 300, config: r2 });
      const res = await fetchImpl(deleteUrl, {
        method: "DELETE",
        signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(8_000) : undefined,
      });
      if (res.ok || res.status === 404) deleted.push(`r2:${key}`);
      return { ok: true, deleted };
    }

    // 3. Vercel Blob deletion
    const blobUrls = urls.filter((u) => /\.public\.blob\.vercel-storage\.com|\.blob\.vercel-storage\.com/i.test(u));
    if (blobUrls.length > 0 && process.env.BLOB_READ_WRITE_TOKEN && typeof blobDel === "function") {
      await blobDel(blobUrls, { token: process.env.BLOB_READ_WRITE_TOKEN });
      deleted.push(...blobUrls);
      return { ok: true, deleted };
    }

    return { ok: true, skipped: true };
  } catch (err) {
    console.warn("[media/storage] deleteMediaObject warning:", err?.message || err);
    return { ok: false, error: err?.message || "Media delete failed" };
  }
}
