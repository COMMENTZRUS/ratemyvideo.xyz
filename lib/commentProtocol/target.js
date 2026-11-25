const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
]);

async function sha256Hex(input) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API unavailable (HTTPS or localhost required)");
  }
  const data = new TextEncoder().encode(input);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function normalizeUrlTarget(raw) {
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return raw.trim().toLowerCase();
  }
  url.protocol = url.protocol.toLowerCase();
  url.hostname = url.hostname.toLowerCase();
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
  const trimmed = id.trim();
  if (type === "url") return normalizeUrlTarget(trimmed);
  if (type === "domain") return trimmed.toLowerCase().replace(/^www\./, "");
  return trimmed;
}

export async function computeTargetHash(type, id) {
  const normalized = normalizeTargetId(type, id);
  return sha256Hex(`${type}:${normalized}`);
}

/**
 * Always anchor thread targets to canonical public origin so threads never split
 * across www, preview deployments, or localhost.
 */
export function reviewRequestThreadTarget(requestId) {
  const origin = String(process.env.NEXT_PUBLIC_RMV_PUBLIC_ORIGIN || "https://ratemyvideo.xyz")
    .trim()
    .replace(/\/$/, "");
  const encodedId = encodeURIComponent(String(requestId || "").trim());
  const id = normalizeUrlTarget(`${origin}/review-requests/${encodedId}`);
  return { type: "url", id };
}
