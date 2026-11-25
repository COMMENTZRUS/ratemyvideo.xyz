import dns from "node:dns/promises";
import net from "node:net";

/** Strict check for http(s) URLs (prevents javascript:, data:, file:, etc.). */
export function isSafeHttpUrl(raw, { requireHttps = false } = {}) {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (requireHttps) return u.protocol === "https:";
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const normalized = ip.toLowerCase();
  if (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd")
  ) {
    return true;
  }
  if (normalized.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const [a, b] = normalized.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  return false;
}

/** Validate outbound webhook URLs against SSRF. */
export async function assertSafeWebhookUrl(raw) {
  const requireHttps = process.env.NODE_ENV === "production";
  if (!isSafeHttpUrl(raw, { requireHttps })) {
    return {
      ok: false,
      error: requireHttps ? "Webhook URL must use https://" : "Webhook URL must use http:// or https://",
    };
  }
  const u = new URL(raw.trim());
  const host = u.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, error: "Webhook host is not allowed" };
  }
  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { ok: false, error: "Private or reserved IP addresses are not allowed" };
    }
    return { ok: true, url: u.toString() };
  }
  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records.length) {
      return { ok: false, error: "Webhook host could not be resolved" };
    }
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        return { ok: false, error: "Webhook host resolves to a private or reserved address" };
      }
    }
  } catch {
    return { ok: false, error: "Webhook host DNS lookup failed" };
  }
  return { ok: true, url: u.toString() };
}

/** Validate that a Vercel Blob URL or uploaded video URL uses https and a public host. */
export function isSafeVideoBlobUrl(raw) {
  if (!raw) return true;
  if (!isSafeHttpUrl(raw, { requireHttps: true })) return false;
  const u = new URL(raw.trim());
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || net.isIP(host)) {
    return false;
  }
  return true;
}

/** Redact an email or user ID into a safe public display handle without exposing PII. */
export function publicReviewerHandle(userId, email = "") {
  const id = String(userId || "").trim();
  if (id.length >= 6) return `reviewer_${id.slice(-6)}`;
  if (email && email.includes("@")) {
    const local = email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8);
    if (local) return `${local}***`;
  }
  return "reviewer";
}
