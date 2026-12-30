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

function parseIpv6Groups(raw) {
  let s = raw;
  const zoneIdx = s.indexOf("%");
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);

  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1) to two 16-bit hex groups
  const lastColon = s.lastIndexOf(":");
  if (lastColon !== -1 && s.slice(lastColon + 1).includes(".")) {
    const v4 = s.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const octets = v4.split(".").map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    s = `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = s.split("::");
  if (parts.length > 2) return null;

  let groups;
  if (parts.length === 2) {
    const left = parts[0] ? parts[0].split(":") : [];
    const right = parts[1] ? parts[1].split(":") : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill("0"), ...right];
  } else {
    groups = s.split(":");
    if (groups.length !== 8) return null;
  }

  const nums = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function isPrivateOrReservedIpv4(ipv4) {
  const [a, b, c] = ipv4.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  // TEST-NET-1 (192.0.2.0/24), benchmarking (198.18.0.0/15), TEST-NET-2 (198.51.100.0/24), TEST-NET-3 (203.0.113.0/24)
  if (a === 192 && b === 0 && c === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

export function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== "string") return true;
  let normalized = ip.trim().toLowerCase();
  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    normalized = normalized.slice(1, -1).trim();
  }
  if (!normalized) return true;

  if (net.isIPv4(normalized)) {
    return isPrivateOrReservedIpv4(normalized);
  }

  const zoneIdx = normalized.indexOf("%");
  const withoutZone = zoneIdx !== -1 ? normalized.slice(0, zoneIdx) : normalized;
  if (!net.isIPv6(withoutZone)) {
    return true;
  }

  const g = parseIpv6Groups(normalized);
  if (!g) return true;

  const isZeroPrefix = (count) => {
    for (let i = 0; i < count; i += 1) {
      if (g[i] !== 0) return false;
    }
    return true;
  };

  // Unspecified :: and loopback ::1
  if (isZeroPrefix(7) && (g[7] === 0 || g[7] === 1)) {
    return true;
  }

  // IPv4-mapped IPv6 ::ffff:0:0/96 (both dotted and hex form, e.g. ::ffff:7f00:1)
  if (isZeroPrefix(5) && g[5] === 0xffff) {
    const mappedIpv4 = `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
    return isPrivateOrReservedIp(mappedIpv4);
  }

  // IPv4-translated IPv6 ::ffff:0:0:0/96 (RFC 2765)
  if (isZeroPrefix(4) && g[4] === 0xffff && g[5] === 0) {
    return true;
  }

  // Deprecated IPv4-compatible ::/96
  if (isZeroPrefix(6)) {
    return true;
  }

  // 6to4 (2002::/16), Teredo (2001::/32), and documentation (2001:db8::/32)
  if (g[0] === 0x2002) {
    return true;
  }
  if (g[0] === 0x2001 && (g[1] === 0x0000 || g[1] === 0x0db8)) {
    return true;
  }

  // NAT64 well-known prefix 64:ff9b::/96 and local-use 64:ff9b:1::/48
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 1)) {
    return true;
  }

  // Link-local fe80::/10 (fe80 - febf) and deprecated site-local fec0::/10
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) {
    return true;
  }

  // Unique local fc00::/7 (fc00 - fdff)
  if ((g[0] & 0xfe00) === 0xfc00) {
    return true;
  }

  // Multicast ff00::/8
  if ((g[0] & 0xff00) === 0xff00) {
    return true;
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
  if (u.username || u.password) {
    return { ok: false, error: "Webhook URL must not contain embedded credentials" };
  }
  if (requireHttps && u.port && u.port !== "443") {
    return { ok: false, error: "Webhook URL must use standard HTTPS port 443 in production" };
  }
  const rawHost = u.hostname.toLowerCase();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (
    host === "localhost" ||
    host === "local" ||
    host === "internal" ||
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

function parseConfiguredHost(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  try {
    const parsed = /^https?:\/\//i.test(value) ? new URL(value) : new URL(`https://${value}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

/** Validate that a media/blob URL uses an allowlisted storage host or a safe relative media path. */
export function isSafeVideoBlobUrl(raw) {
  if (!raw) return true;
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return true;

  // Allow safe relative signed media paths only (never protocol-relative `//` or traversal)
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("..") || trimmed.includes("\\")) {
      return false;
    }
    return /^\/api\/videos\/[a-zA-Z0-9_-]+\/media(?:\?[^\s#]*)?$/.test(trimmed);
  }

  if (!isSafeHttpUrl(trimmed, { requireHttps: true })) return false;
  const u = new URL(trimmed);
  if (u.username || u.password) return false;
  const rawHost = u.hostname.toLowerCase();
  const host = rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    net.isIP(host)
  ) {
    return false;
  }

  if (
    host === "blob.vercel-storage.com" ||
    host.endsWith(".blob.vercel-storage.com") ||
    host.endsWith(".r2.cloudflarestorage.com") ||
    host.endsWith(".r2.dev") ||
    host.endsWith(".b-cdn.net")
  ) {
    return true;
  }

  const configuredR2Host = parseConfiguredHost(process.env.R2_PUBLIC_BASE_URL);
  if (configuredR2Host && host === configuredR2Host) return true;

  const configuredBunnyHost = parseConfiguredHost(process.env.BUNNY_STREAM_CDN_HOST);
  if (configuredBunnyHost && host === configuredBunnyHost) return true;

  return false;
}

/**
 * Sanitize an optional public display name / synced Comment Protocol username.
 * Rejects email-shaped strings so personal emails are never exposed publicly.
 */
export function sanitizeDisplayName(raw) {
  if (!raw || typeof raw !== "string") return "";
  const cleaned = Array.from(raw, (ch) => {
    const code = ch.codePointAt(0) || 0;
    return code < 32 || code === 127 ? " " : ch;
  })
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  if (!cleaned) return "";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) return "";
  return cleaned;
}

/** Redact an email or user ID into a safe public display handle without exposing PII. */
export function publicReviewerHandle(userId, email = "", displayName = "") {
  const safeName = sanitizeDisplayName(displayName);
  if (safeName) return safeName;
  const id = String(userId || "").trim();
  if (id.length >= 6) return `reviewer_${id.slice(-6)}`;
  if (email && email.includes("@")) {
    const local = email.split("@")[0].replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 8);
    if (local) return `${local}***`;
  }
  return "reviewer";
}
