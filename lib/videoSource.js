const YT_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YT_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

/**
 * Extracts a validated 11-character YouTube video ID from standard watch,
 * short-link (youtu.be), Shorts, Live, or embed URLs. Returns "" if invalid.
 */
export function extractYouTubeVideoId(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return "";
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  const host = url.hostname.toLowerCase();
  if (!ALLOWED_YT_HOSTS.has(host)) return "";

  let candidate = "";
  if (host === "youtu.be" || host === "www.youtu.be") {
    candidate = url.pathname.replace(/^\/+/, "").split("/")[0] || "";
  } else {
    const parts = url.pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    if (parts[0] === "watch" || parts.length === 0) {
      candidate = url.searchParams.get("v") || "";
    } else if (["embed", "shorts", "live", "v"].includes(parts[0])) {
      candidate = parts[1] || "";
    } else {
      candidate = url.searchParams.get("v") || "";
    }
  }

  return YT_ID_RE.test(candidate) ? candidate : "";
}

export function isYouTubeUrl(raw) {
  return Boolean(extractYouTubeVideoId(raw));
}

export function canonicalYouTubeWatchUrl(videoId) {
  if (!YT_ID_RE.test(String(videoId || ""))) return "";
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function youtubeThumbnailUrl(videoId) {
  if (!YT_ID_RE.test(String(videoId || ""))) return "";
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

export function youtubeEmbedUrl(videoId, { reviewMode = "full", hookSeconds = 10, startSeconds = null } = {}) {
  if (!YT_ID_RE.test(String(videoId || ""))) return "";
  const params = new URLSearchParams({
    rel: "0",
    modestbranding: "1",
  });
  if (startSeconds != null && Number.isFinite(Number(startSeconds)) && Number(startSeconds) > 0) {
    params.set("start", String(Math.floor(Number(startSeconds))));
  }
  if (reviewMode === "hook") {
    const end = Math.min(120, Math.max(3, Math.floor(Number(hookSeconds) || 10)));
    params.set("end", String(end));
  }
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}
