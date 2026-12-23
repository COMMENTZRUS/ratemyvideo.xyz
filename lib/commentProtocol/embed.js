import { normalizeUrlTarget } from "./target.js";

export const DEFAULT_EMBED_ORIGIN = "https://www.commentprotocol.com";
export const ALLOWED_EMBED_ORIGINS = [
  "https://www.commentprotocol.com",
  "https://commentprotocol.com",
];

function cleanDomain(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/^www\./, "");
}

function escapeHtmlAttr(val) {
  return String(val || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Resolves a trusted Comment Protocol origin for iframe embeds and postMessage checks.
 * Matches `public/embed.js` on commentprotocol.com.
 */
export function resolveCommentProtocolEmbedOrigin(raw) {
  const candidate = String(
    raw ?? process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ?? "",
  ).trim();
  if (!candidate) return DEFAULT_EMBED_ORIGIN;
  try {
    const parsed = new URL(candidate);
    const isLocalHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (isLocalHttp) return parsed.origin;
    if (parsed.protocol === "https:" && ALLOWED_EMBED_ORIGINS.includes(parsed.origin)) {
      if (parsed.origin === "https://commentprotocol.com") {
        return DEFAULT_EMBED_ORIGIN;
      }
      return parsed.origin;
    }
  } catch {
    // fall back to default
  }
  return DEFAULT_EMBED_ORIGIN;
}

export function isTrustedEmbedMessageOrigin(origin, configuredOrigin = DEFAULT_EMBED_ORIGIN) {
  if (!origin || typeof origin !== "string") return false;
  if (origin === configuredOrigin) return true;
  return ALLOWED_EMBED_ORIGINS.includes(origin);
}

/**
 * Builds the exact `/embed/protocol` iframe URL from commentprotocol.com/developers.
 */
export function buildProtocolEmbedSrc({
  targetUrl,
  appId = "ratemyvideo",
  theme = "light",
  embedId = "",
  origin = resolveCommentProtocolEmbedOrigin(),
}) {
  const normalizedUrl = normalizeUrlTarget(targetUrl);
  const safeTheme = theme === "dark" ? "dark" : "light";
  const qs = new URLSearchParams({
    url: normalizedUrl,
    appId: String(appId || "ratemyvideo").trim() || "ratemyvideo",
    theme: safeTheme,
  });
  if (embedId) qs.set("embedId", String(embedId).trim());
  return `${origin.replace(/\/$/, "")}/embed/protocol?${qs.toString()}`;
}

/**
 * Builds the `/embed/{domain}` iframe URL (Domain Thread + USDC Prize Pool + inline composer).
 */
export function buildDomainEmbedSrc({
  domain = "ratemyvideo.xyz",
  targetUrl = "",
  theme = "light",
  embedId = "",
  origin = resolveCommentProtocolEmbedOrigin(),
}) {
  const cleanHost = cleanDomain(domain) || "ratemyvideo.xyz";
  const safeTheme = theme === "dark" ? "dark" : "light";
  const qs = new URLSearchParams({ theme: safeTheme });
  if (embedId) qs.set("embedId", String(embedId).trim());
  if (targetUrl) {
    qs.set("url", normalizeUrlTarget(targetUrl));
  }
  return `${origin.replace(/\/$/, "")}/embed/${encodeURIComponent(cleanHost)}?${qs.toString()}`;
}

/**
 * Generates the drop-in 1-line `<script src=".../embed.js">` snippet matching
 * https://www.commentprotocol.com/developers.
 */
export function buildEmbedScriptSnippet({
  mode = "protocol",
  targetUrl,
  domain = "ratemyvideo.xyz",
  appId = "ratemyvideo",
  theme = "light",
  height = 480,
  autoResize = true,
  origin = DEFAULT_EMBED_ORIGIN,
}) {
  const safeOrigin = resolveCommentProtocolEmbedOrigin(origin);
  const normalizedUrl = targetUrl ? normalizeUrlTarget(targetUrl) : "";
  const safeTheme = theme === "dark" ? "dark" : "light";
  const clampedHeight = Math.min(3000, Math.max(260, Number(height) || 480));
  const attrs = [`src="${escapeHtmlAttr(`${safeOrigin}/embed.js`)}"`];

  if (mode === "domain") {
    attrs.push(`data-domain="${escapeHtmlAttr(cleanDomain(domain) || "ratemyvideo.xyz")}"`);
    if (normalizedUrl) {
      attrs.push(`data-url="${escapeHtmlAttr(normalizedUrl)}"`);
    }
  } else {
    attrs.push(`data-mode="protocol"`);
    if (normalizedUrl) {
      attrs.push(`data-url="${escapeHtmlAttr(normalizedUrl)}"`);
    }
    const cleanApp = String(appId || "ratemyvideo").trim();
    if (cleanApp) {
      attrs.push(`data-app="${escapeHtmlAttr(cleanApp)}"`);
    }
  }

  if (safeTheme !== "light") {
    attrs.push(`data-theme="${safeTheme}"`);
  }
  if (clampedHeight !== 560) {
    attrs.push(`data-height="${clampedHeight}"`);
  }
  if (!autoResize) {
    attrs.push(`data-auto-resize="false"`);
  }

  return `<script\n  ${attrs.join("\n  ")}\n  async\n></script>`;
}

/**
 * Direct link to open or post in the full Comment Protocol thread for a URL.
 */
export function buildOpenThreadHref(targetUrl, origin = DEFAULT_EMBED_ORIGIN) {
  const safeOrigin = resolveCommentProtocolEmbedOrigin(origin);
  try {
    const normalizedUrl = normalizeUrlTarget(targetUrl);
    const parsed = new URL(normalizedUrl);
    const host = cleanDomain(parsed.hostname) || "ratemyvideo.xyz";
    return `${safeOrigin}/thread/${encodeURIComponent(host)}?url=${encodeURIComponent(normalizedUrl)}`;
  } catch {
    return `${safeOrigin}/thread/ratemyvideo.xyz`;
  }
}
