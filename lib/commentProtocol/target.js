const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
]);

export function assertNoNewlines(fieldName, value) {
  if (/[\r\n\0]/.test(String(value || ""))) {
    throw new Error(`Invalid ${fieldName}: control characters/newlines are not allowed`);
  }
}

export async function sha256Hex(input) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API unavailable (HTTPS or localhost required)");
  }
  const data = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeUrlTarget(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) throw new Error("Invalid URL target: empty string");
  assertNoNewlines("target.id", trimmed);

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("Invalid URL target: malformed URL");
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") {
    throw new Error(`Unsupported URL target scheme: ${protocol}`);
  }
  url.protocol = protocol;
  url.hostname = url.hostname.toLowerCase();
  // Strip embedded credentials so they never leak into public targets (EC-01..EC-29 parity)
  url.username = "";
  url.password = "";
  if ((url.protocol === "https:" && url.port === "443") || (url.protocol === "http:" && url.port === "80")) {
    url.port = "";
  }
  url.hash = "";
  const params = [...url.searchParams.entries()]
    .filter(([key]) => !TRACKING_PARAMS.has(key.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b));
  url.search = "";
  for (const [key, value] of params) {
    url.searchParams.append(key, value);
  }
  let normalized = url.toString();
  if (normalized.endsWith("/") && url.pathname !== "/") {
    normalized = normalized.slice(0, -1);
  }
  return normalized;
}

export function normalizeTargetId(type, id) {
  const trimmed = String(id || "").trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error("Invalid target id: must be 1..2048 characters");
  }
  assertNoNewlines("target.id", trimmed);
  if (type === "url") return normalizeUrlTarget(trimmed);
  if (type === "domain") return trimmed.toLowerCase().replace(/^www\./, "");
  return trimmed;
}

export async function computeTargetHash(type, id) {
  const normalized = normalizeTargetId(type, id);
  return sha256Hex(`${type}:${normalized}`);
}

export function getRmvPublicOrigin() {
  return String(process.env.NEXT_PUBLIC_RMV_PUBLIC_ORIGIN || "https://ratemyvideo.xyz")
    .trim()
    .replace(/\/$/, "");
}

/**
 * Always anchor thread targets to canonical public origin so threads never split
 * across www, preview deployments, or localhost.
 */
export function reviewRequestThreadTarget(requestId) {
  const origin = getRmvPublicOrigin();
  const encodedId = encodeURIComponent(String(requestId || "").trim());
  const id = normalizeUrlTarget(`${origin}/review-requests/${encodedId}`);
  return { type: "url", id };
}

/**
 * Canonical URL target for a standalone shareable video link page (`/videos/[id]`).
 */
export function videoThreadTarget(videoId) {
  const origin = getRmvPublicOrigin();
  const encodedId = encodeURIComponent(String(videoId || "").trim());
  const id = normalizeUrlTarget(`${origin}/videos/${encodedId}`);
  return { type: "url", id };
}
