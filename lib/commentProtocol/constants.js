import {
  ARWEAVE_TX_ID_RE,
  COMMENT_SCHEMA,
  CONTENT_ADDRESSED_COMMENT_ID_RE,
  MAX_BODY_LENGTH,
  PROTOCOL_NAME,
  SIGNATURE_DOMAIN,
  buildSafeArweaveUrl,
  flattenProtocolRoots as sdkFlattenProtocolRoots,
  isContentAddressedCommentId,
  validateCustomIndexerOrigin,
} from "@commentzrus/protocol-sdk/browser";

export {
  ARWEAVE_TX_ID_RE,
  COMMENT_SCHEMA,
  CONTENT_ADDRESSED_COMMENT_ID_RE,
  MAX_BODY_LENGTH,
  PROTOCOL_NAME,
  SIGNATURE_DOMAIN,
  buildSafeArweaveUrl,
  isContentAddressedCommentId,
};

/** Accepts both 64-char content-addressed hex IDs and legacy CUIDs / IDs. */
export const VALID_COMMENT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
export const CUSTOM_INDEXER_STORAGE_KEY = "rmv_cp_custom_indexer_origin_v1";

export function isValidCommentId(id) {
  if (typeof id !== "string") return false;
  const trimmed = id.trim();
  return CONTENT_ADDRESSED_COMMENT_ID_RE.test(trimmed) || VALID_COMMENT_ID_RE.test(trimmed);
}

export function safeArweaveUrl(arweaveTxId, arweaveUrl) {
  const fromId = buildSafeArweaveUrl(arweaveTxId);
  if (fromId) return fromId;
  const cleanUrl = typeof arweaveUrl === "string" ? arweaveUrl.trim() : "";
  if (cleanUrl) {
    try {
      const parsed = new URL(cleanUrl);
      const match = /^\/([A-Za-z0-9_-]{43})$/.exec(parsed.pathname);
      if (
        parsed.protocol === "https:" &&
        parsed.hostname.toLowerCase() === "arweave.net" &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port &&
        !parsed.search &&
        !parsed.hash &&
        match &&
        ARWEAVE_TX_ID_RE.test(match[1])
      ) {
        return `https://arweave.net/${match[1]}`;
      }
    } catch {
      /* ignore invalid URL */
    }
  }
  return null;
}

export function loadCustomIndexerOrigin() {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(CUSTOM_INDEXER_STORAGE_KEY);
    if (!val || !val.trim()) return null;
    return validateCustomIndexerOrigin(val, {
      allowDevLocalhost: process.env.NODE_ENV !== "production",
    });
  } catch {
    return null;
  }
}

export function saveCustomIndexerOrigin(origin) {
  if (typeof window === "undefined") return null;
  if (!origin || !String(origin).trim()) {
    window.localStorage.removeItem(CUSTOM_INDEXER_STORAGE_KEY);
    return null;
  }
  const clean = validateCustomIndexerOrigin(String(origin), {
    allowDevLocalhost: process.env.NODE_ENV !== "production",
  });
  if (!clean) {
    throw new Error("Indexer URL must use https:// (or http://localhost for local nodes).");
  }
  window.localStorage.setItem(CUSTOM_INDEXER_STORAGE_KEY, clean);
  return clean;
}

export function getRmvAppId() {
  return String(process.env.NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID || "ratemyvideo").trim();
}

/**
 * Absolute upstream URL for server-side fetches (never relative).
 * Uses canonical `https://www.commentprotocol.com` so 307 redirects never strip Authorization headers.
 */
export function getCommentProtocolServerOrigin() {
  const raw =
    process.env.COMMENT_PROTOCOL_API_URL ||
    process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ||
    "https://www.commentprotocol.com";
  const trimmed = String(raw).trim().replace(/\/+$/, "");
  if (!trimmed) return "https://www.commentprotocol.com";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" && parsed.hostname.toLowerCase() === "commentprotocol.com") {
      parsed.hostname = "www.commentprotocol.com";
      return parsed.toString().replace(/\/+$/, "");
    }
  } catch {
    // fall through
  }
  return trimmed;
}

/**
 * Browser-safe base URL. Uses same-origin Next.js rewrite `/api/comment-protocol` in the browser
 * to avoid cross-origin CORS failures on preview/custom domains, and absolute URL on the server.
 */
export function getCommentProtocolApiBase() {
  if (typeof window !== "undefined") {
    return "/api/comment-protocol";
  }
  return getCommentProtocolServerOrigin();
}

export function flattenProtocolRoots(nodes, category = null) {
  if (!Array.isArray(nodes)) return [];
  const normalized = nodes.map((n) => {
    const walletStr = typeof n?.authorWallet === "string" ? n.authorWallet : "";
    return {
      ...n,
      id: n?.id || "",
      authorWallet: walletStr,
      authorUsername: n?.authorUsername || (walletStr ? walletStr.slice(0, 8) : "anonymous"),
      body: n?.body || "",
      createdAt: n?.createdAt || "",
      score: Number(n?.score || 0),
      replies: Array.isArray(n?.replies) ? n.replies.filter((r) => Boolean(r?.id)) : [],
    };
  });
  const legacyList = sdkFlattenProtocolRoots(normalized, category ?? undefined);
  return normalized.map((n, idx) => ({
    ...legacyList[idx],
    category: category ?? n?.categoryTag ?? "ratemyvideo",
    cid: n?.cid || "",
    cidHash: n?.cidHash || "",
    targetHash: n?.targetHash || "",
    contentAddressed: Boolean(n?.contentAddressed ?? isContentAddressedCommentId(n?.id)),
    commitTxSignature: n?.commitTxSignature || null,
    arweaveTxId: n?.arweaveTxId || null,
    arweaveUrl: safeArweaveUrl(n?.arweaveTxId, n?.arweaveUrl),
    source: n?.source || "api",
    forceIncludeTxSig: n?.forceIncludeTxSig || null,
  }));
}
