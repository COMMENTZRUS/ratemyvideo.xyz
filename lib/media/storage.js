import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { del } from "@vercel/blob";

const MEDIA_PREFIX = "rmv";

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

function safeDecodePath(pathname) {
  try {
    return decodeURIComponent(String(pathname || ""));
  } catch {
    return "";
  }
}

function hasPathTraversal(value) {
  const raw = String(value || "");
  if (!raw || raw.includes("\0") || raw.includes("\\")) return true;
  const decoded = safeDecodePath(raw);
  if (!decoded) return true;
  return (
    raw.split("/").some((seg) => seg === "..") ||
    decoded.split("/").some((seg) => seg === "..")
  );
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

/**
 * Extracts the R2 object key from a URL pointing at EITHER `r2.publicBaseUrl`
 * OR `https://${r2.endpointHost}/${r2.bucket}/...`. Returns `""` if not an R2 URL or unsafe.
 */
export function extractR2KeyFromUrl(rawUrl, r2 = getR2Config()) {
  if (!r2 || !rawUrl) return "";
  let parsed;
  try {
    parsed = new URL(String(rawUrl).trim());
  } catch {
    return "";
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";

  if (r2.publicBaseUrl) {
    try {
      const pub = new URL(r2.publicBaseUrl);
      if (parsed.origin.toLowerCase() === pub.origin.toLowerCase()) {
        const basePath = pub.pathname.replace(/\/+$/, "");
        const expectedPrefix = `${basePath}/`;
        if (parsed.pathname.startsWith(expectedPrefix)) {
          const key = safeDecodePath(parsed.pathname.slice(expectedPrefix.length)).replace(/^\/+/, "");
          if (key && !hasPathTraversal(key)) return key;
        }
      }
    } catch {
      // ignore invalid publicBaseUrl
    }
  }

  if (parsed.hostname.toLowerCase() === r2.endpointHost.toLowerCase()) {
    const rawPrefix = `/${r2.bucket}/`;
    const encPrefix = `/${encodeRfc3986(r2.bucket)}/`;
    let remainder = "";
    if (parsed.pathname.startsWith(rawPrefix)) {
      remainder = parsed.pathname.slice(rawPrefix.length);
    } else if (parsed.pathname.startsWith(encPrefix)) {
      remainder = parsed.pathname.slice(encPrefix.length);
    }
    if (remainder) {
      const key = safeDecodePath(remainder).replace(/^\/+/, "");
      if (key && !hasPathTraversal(key)) return key;
    }
  }

  return "";
}

/** True when a URL points at a Vercel Blob storage hostname. */
export function isVercelBlobUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === "blob.vercel-storage.com" || /\.(public\.)?blob\.vercel-storage\.com$/i.test(host);
  } catch {
    return false;
  }
}

/**
 * Validates that a redirect target for `/api/videos/[id]/media` belongs to an allowed
 * media storage origin (Bunny CDN, configured R2 endpoint/public base, or Vercel Blob).
 */
export function isAllowedMediaRedirectTarget(
  targetUrl,
  { r2 = getR2Config(), bunny = getBunnyStreamConfig() } = {},
) {
  let parsed;
  try {
    parsed = new URL(String(targetUrl || "").trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();

  if (bunny?.cdnHostname && host === bunny.cdnHostname.toLowerCase()) {
    return true;
  }
  if (r2) {
    if (host === r2.endpointHost.toLowerCase()) return true;
    if (r2.publicBaseUrl) {
      try {
        const pub = new URL(r2.publicBaseUrl);
        if (parsed.origin.toLowerCase() === pub.origin.toLowerCase()) return true;
      } catch {
        // ignore
      }
    }
  }
  if (isVercelBlobUrl(targetUrl)) return true;
  return false;
}

/**
 * Verifies that an R2 or Vercel Blob media URL matches configured storage hostnames
 * AND belongs strictly under `/rmv/${userId}/` with no path traversal.
 */
export function isOwnedStorageUrl(rawUrl, userId, { r2 = getR2Config() } = {}) {
  const uid = String(userId || "").trim();
  const cleanUrl = String(rawUrl || "").trim();
  if (!uid || !cleanUrl || hasPathTraversal(cleanUrl)) return false;

  const expectedKeyPrefix = `${MEDIA_PREFIX}/${uid}/`;

  const r2Key = extractR2KeyFromUrl(cleanUrl, r2);
  if (r2Key) {
    return r2Key.startsWith(expectedKeyPrefix) && !hasPathTraversal(r2Key);
  }

  if (isVercelBlobUrl(cleanUrl)) {
    try {
      const parsed = new URL(cleanUrl);
      const decodedPath = safeDecodePath(parsed.pathname);
      if (!decodedPath || hasPathTraversal(decodedPath)) return false;
      return decodedPath.startsWith(`/${expectedKeyPrefix}`);
    } catch {
      return false;
    }
  }

  return false;
}

function bunnyKeyMatchesOwner(storageKey, ownerUserId) {
  const key = String(storageKey || "").trim();
  if (!key.startsWith("bunny:")) return false;
  const parts = key.slice("bunny:".length).split("/");
  if (parts.length !== 2) return false;
  const [guid, keyOwner] = parts;
  if (!guid || !/^[a-zA-Z0-9_-]{4,128}$/.test(guid)) return false;
  if (ownerUserId && keyOwner !== String(ownerUserId).trim()) return false;
  return true;
}

function extractBunnyGuid(video) {
  const storageKey = String(video?.storage_key || video?.storageKey || "").trim();
  if (storageKey.startsWith("bunny:")) {
    const guid = storageKey.slice("bunny:".length).split("/")[0];
    if (guid && /^[a-zA-Z0-9_-]{4,128}$/.test(guid)) return guid;
  }
  const bunny = getBunnyStreamConfig();
  if (!bunny) return "";
  for (const candidate of [
    video?.stream_url,
    video?.streamUrl,
    video?.blob_url,
    video?.blobUrl,
    video?.thumbnail_url,
    video?.thumbnailUrl,
  ]) {
    if (!candidate) continue;
    try {
      const u = new URL(String(candidate).trim());
      if (u.protocol === "https:" && u.hostname.toLowerCase() === bunny.cdnHostname.toLowerCase()) {
        const segs = u.pathname.split("/").filter(Boolean);
        const first = segs[0]?.startsWith("bcdn_token=") ? segs[1] : segs[0];
        if (first && /^[a-zA-Z0-9_-]{4,128}$/.test(first)) return first;
      }
    } catch {
      // ignore
    }
  }
  return "";
}

/** Signs an AWS SigV4 presigned URL for Cloudflare R2 (PUT or GET or DELETE). */
export function signR2PresignedUrl({
  method = "PUT",
  storageKey,
  expiresInSeconds = 900,
  contentType = "",
  contentLength = null,
  config = getR2Config(),
  now = new Date(),
}) {
  if (!config) return "";
  const cleanMethod = String(method || "GET").toUpperCase();
  const expires = Math.max(60, Math.min(604_800, Math.floor(Number(expiresInSeconds) || 900)));
  const { amzDate, dateStamp } = formatAmzDate(now);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const canonicalUri = `/${encodeRfc3986(config.bucket)}/${encodeS3KeyPath(storageKey)}`;

  const headersMap = { host: config.endpointHost };
  if (cleanMethod === "PUT") {
    const cleanLength = Number(contentLength);
    if (contentLength != null && Number.isFinite(cleanLength) && cleanLength > 0) {
      headersMap["content-length"] = String(Math.floor(cleanLength));
    }
    const cleanType = String(contentType || "").trim();
    if (cleanType) {
      headersMap["content-type"] = cleanType;
    }
  }
  const signedHeaderNames = Object.keys(headersMap).sort();
  const signedHeaders = signedHeaderNames.join(";");
  const canonicalHeaders = signedHeaderNames.map((k) => `${k}:${headersMap[k]}\n`).join("");

  const queryParams = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${config.accessKeyId}/${credentialScope}`],
    ["X-Amz-Date", amzDate],
    ["X-Amz-Expires", String(expires)],
    ["X-Amz-SignedHeaders", signedHeaders],
  ].sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalQuery = queryParams
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join("&");
  const canonicalRequest = [
    cleanMethod,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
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

/**
 * Signs a Bunny CDN token-authenticated URL for video playback or thumbnails.
 * When `tokenPath` (e.g. `/${guid}/`) is provided, uses Bunny CDN V2 path-based directory
 * token auth (`/bcdn_token=...&expires=...&token_path=%2F${guid}%2F/${guid}/playlist.m3u8`)
 * so HLS sub-playlists and `.ts`/`.m4s` media segments automatically inherit the token.
 */
export function signBunnyPlaybackUrl({
  path,
  tokenPath = "",
  expiresInSeconds = 3600,
  config = getBunnyStreamConfig(),
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!config) return "";
  const cleanPath = String(path || "").startsWith("/") ? String(path) : `/${String(path || "")}`;
  const baseUrl = `https://${config.cdnHostname}${cleanPath}`;
  if (!config.tokenAuthKey) return baseUrl;
  const expires = nowSec + Math.max(60, Math.floor(Number(expiresInSeconds) || 3600));

  const cleanTokenPath = String(tokenPath || "").trim();
  if (cleanTokenPath) {
    const normTokenPath = cleanTokenPath.startsWith("/") ? cleanTokenPath : `/${cleanTokenPath}`;
    const raw = `${config.tokenAuthKey}${normTokenPath}${expires}token_path=${normTokenPath}`;
    const token = createHash("sha256")
      .update(raw, "utf8")
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    return `https://${config.cdnHostname}/bcdn_token=${encodeURIComponent(token)}&expires=${expires}&token_path=${encodeURIComponent(normTokenPath)}${cleanPath}`;
  }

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
  const configured = String(
    process.env.MEDIA_SIGNING_SECRET || process.env.SESSION_SECRET || "",
  ).trim();
  if (process.env.NODE_ENV === "production") {
    if (configured.length < 32) {
      throw new Error(
        "MEDIA_SIGNING_SECRET (or SESSION_SECRET) must be configured with at least 32 characters in production.",
      );
    }
    return configured;
  }
  return configured || "rmv-dev-media-sign";
}

/**
 * Signs an HMAC-SHA256 upload receipt binding `(userId, provider, storageKey, streamStorageKey, videoGuid, exp)`
 * minted by `POST /api/uploads/sign` and verified by `POST /api/videos`.
 */
export function signUploadReceipt({
  userId,
  provider,
  storageKey,
  streamStorageKey = "",
  videoGuid = "",
  exp,
  expiresInSeconds = 3600,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  const resolvedExp = Number.isFinite(Number(exp))
    ? Math.floor(Number(exp))
    : nowSec + Math.max(60, Math.min(86_400, Math.floor(Number(expiresInSeconds) || 3600)));
  const payload = {
    v: 1,
    u: String(userId || "").trim(),
    p: String(provider || "").trim(),
    k: String(storageKey || "").trim(),
    sk: String(streamStorageKey || "").trim(),
    g: String(videoGuid || "").trim(),
    exp: resolvedExp,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = createHmac("sha256", getMediaSigningSecret())
    .update(`upload_receipt:${encoded}`, "utf8")
    .digest("base64url");
  return `${encoded}.${sig}`;
}

/** Verifies a signed upload receipt and ensures it belongs to `expectedUserId` and has not expired. */
export function verifyUploadReceipt(token, expectedUserId = "", nowSec = Math.floor(Date.now() / 1000)) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const expectedSig = createHmac("sha256", getMediaSigningSecret())
      .update(`upload_receipt:${parts[0]}`, "utf8")
      .digest("base64url");
    const a = Buffer.from(parts[1], "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

    const parsed = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!parsed || parsed.v !== 1) return null;
    const exp = Number(parsed.exp);
    if (!Number.isFinite(exp) || exp < nowSec) return null;
    const uid = String(parsed.u || "").trim();
    if (!uid) return null;
    if (expectedUserId && uid !== String(expectedUserId).trim()) return null;

    return {
      userId: uid,
      provider: String(parsed.p || "").trim(),
      storageKey: String(parsed.k || "").trim(),
      streamStorageKey: String(parsed.sk || "").trim(),
      videoGuid: String(parsed.g || "").trim(),
      exp,
    };
  } catch {
    return null;
  }
}

/** Generates a short-lived HMAC-signed token for private media access via `/api/videos/[id]/media`. */
export function signPrivateMediaToken({ videoId, expiresInSeconds = 1800, nowSec = Math.floor(Date.now() / 1000) }) {
  const exp = nowSec + Math.max(60, Math.min(86_400, Math.floor(Number(expiresInSeconds) || 1800)));
  const payload = `${String(videoId || "").trim()}:${exp}`;
  const sig = createHmac("sha256", getMediaSigningSecret()).update(payload, "utf8").digest("base64url");
  return `${exp}.${sig}`;
}

export function verifyPrivateMediaToken(token, videoId, nowSec = Math.floor(Date.now() / 1000)) {
  try {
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
  } catch {
    return false;
  }
}

/**
 * Resolves the safe thumbnail URL for a video record.
 * Signs Bunny CDN thumbnails when `BUNNY_STREAM_TOKEN_AUTH_KEY` is configured.
 */
export function resolveThumbnailMediaUrl(video, { expiresInSeconds = 3600 } = {}) {
  const rawThumb = String(video?.thumbnail_url || video?.thumbnailUrl || "").trim();
  if (!rawThumb) return "";
  const bunny = getBunnyStreamConfig();
  if (bunny?.tokenAuthKey) {
    const guid = extractBunnyGuid(video);
    if (guid && rawThumb.includes(bunny.cdnHostname)) {
      return signBunnyPlaybackUrl({
        path: `/${guid}/thumbnail.jpg`,
        expiresInSeconds,
        config: bunny,
      });
    }
  }
  return rawThumb;
}

/**
 * Resolves the safe playback URL for a video record.
 * - Private videos hosted on R2/Bunny/Blob always receive a short-lived signed URL instead of raw unsigned URLs.
 * - Public R2 videos stored with an endpointHost URL (e.g. toggled private -> public) are rewritten to `publicBaseUrl` or signed.
 * - Bunny Stream playback URLs always use V2 directory token auth when `tokenAuthKey` is configured.
 */
export function resolvePlaybackMediaUrl(
  video,
  { isPrivate = false, expiresInSeconds = 1800, ownerUserId = "" } = {},
) {
  const rawUrl = String(video?.stream_url || video?.streamUrl || video?.blob_url || video?.blobUrl || "").trim();
  if (!rawUrl) return "";

  const storageKey = String(video?.storage_key || video?.storageKey || "").trim();
  const effectiveOwner = String(ownerUserId || video?.user_id || video?.userId || "").trim();
  const bunny = getBunnyStreamConfig();
  const r2 = getR2Config();

  // Bunny Stream (private OR public when tokenAuthKey is configured) -> V2 directory token auth for HLS segments
  if (bunny && storageKey.startsWith("bunny:")) {
    if (effectiveOwner && !bunnyKeyMatchesOwner(storageKey, effectiveOwner)) {
      return "";
    }
    const guid = storageKey.slice("bunny:".length).split("/")[0];
    if (guid && (isPrivate || bunny.tokenAuthKey)) {
      return signBunnyPlaybackUrl({
        path: `/${guid}/playlist.m3u8`,
        tokenPath: `/${guid}/`,
        expiresInSeconds,
        config: bunny,
      });
    }
  }

  // Public video handling (including private -> public R2 endpointHost rewrite)
  if (!isPrivate) {
    if (r2 && !storageKey.includes("/youtube/")) {
      const r2Key = extractR2KeyFromUrl(rawUrl, r2);
      if (r2Key) {
        if (effectiveOwner && !r2Key.startsWith(`${MEDIA_PREFIX}/${effectiveOwner}/`)) {
          return "";
        }
        try {
          const parsed = new URL(rawUrl);
          if (parsed.hostname.toLowerCase() === r2.endpointHost.toLowerCase()) {
            if (r2.publicBaseUrl) {
              return `${r2.publicBaseUrl}/${r2Key}`;
            }
            return signR2PresignedUrl({ method: "GET", storageKey: r2Key, expiresInSeconds, config: r2 });
          }
        } catch {
          // ignore
        }
      }
    }
    return rawUrl;
  }

  // Private Cloudflare R2 object -> SigV4 presigned GET URL (checks BOTH publicBaseUrl and endpointHost)
  if (r2 && !storageKey.includes("/youtube/")) {
    const r2Key = extractR2KeyFromUrl(rawUrl, r2);
    if (r2Key) {
      if (effectiveOwner && !r2Key.startsWith(`${MEDIA_PREFIX}/${effectiveOwner}/`)) {
        return "";
      }
      return signR2PresignedUrl({ method: "GET", storageKey: r2Key, expiresInSeconds, config: r2 });
    }
  }

  // Fallback (e.g. Vercel Blob private upload): route through signed `/api/videos/[id]/media`
  if (video?.id && !/youtube\.com|youtu\.be/i.test(rawUrl)) {
    if (effectiveOwner && isVercelBlobUrl(rawUrl) && !isOwnedStorageUrl(rawUrl, effectiveOwner, { r2 })) {
      return "";
    }
    const token = signPrivateMediaToken({ videoId: video.id, expiresInSeconds });
    return `/api/videos/${encodeURIComponent(video.id)}/media?token=${encodeURIComponent(token)}`;
  }
  return rawUrl;
}

/**
 * Deletes the underlying media object (Bunny Stream, Cloudflare R2, or Vercel Blob)
 * when a creator deletes a video. Verifies `ownerUserId` ownership when provided.
 * Never throws so DB deletion stays authoritative.
 */
export async function deleteMediaObject(
  { storageKey = "", blobUrl = "", streamUrl = "", ownerUserId = "" } = {},
  { fetchImpl = globalThis.fetch, blobDel = del } = {},
) {
  const key = String(storageKey || "").trim();
  const owner = String(ownerUserId || "").trim();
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
      if (owner && !bunnyKeyMatchesOwner(key, owner)) {
        return { ok: true, skipped: true, reason: "owner_mismatch" };
      }
      const guid = key.slice("bunny:".length).split("/")[0];
      if (guid && /^[a-zA-Z0-9_-]{4,128}$/.test(guid)) {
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

    // 2. Cloudflare R2 deletion (supports BOTH publicBaseUrl and endpointHost URLs)
    const r2 = getR2Config();
    if (r2) {
      const r2Keys = new Set();
      for (const u of urls) {
        const extracted = extractR2KeyFromUrl(u, r2);
        if (extracted) r2Keys.add(extracted);
      }
      if (r2Keys.size > 0 && key && !hasPathTraversal(key)) {
        r2Keys.add(key);
      }
      const ownedKeys = [...r2Keys].filter(
        (k) => !hasPathTraversal(k) && (!owner || k.startsWith(`${MEDIA_PREFIX}/${owner}/`)),
      );
      if (ownedKeys.length > 0) {
        for (const k of ownedKeys) {
          const deleteUrl = signR2PresignedUrl({ method: "DELETE", storageKey: k, expiresInSeconds: 300, config: r2 });
          const res = await fetchImpl(deleteUrl, {
            method: "DELETE",
            signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(8_000) : undefined,
          });
          if (res.ok || res.status === 404) deleted.push(`r2:${k}`);
        }
        return { ok: true, deleted };
      }
    }

    // 3. Vercel Blob deletion
    const blobUrls = urls.filter((u) => {
      if (!isVercelBlobUrl(u)) return false;
      if (!owner) return true;
      return isOwnedStorageUrl(u, owner, { r2 });
    });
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
