export const PROTOCOL_NAME = "comment-protocol";
export const COMMENT_SCHEMA = "comment.v1";
export const SIGNATURE_DOMAIN = "COMMENT_PROTOCOL_COMMENT_V1";
export const MAX_BODY_LENGTH = 4000;

/** Deterministic 64-char lowercase hex content-addressed commentId (`sha256(canonicalJson)`). */
export const CONTENT_ADDRESSED_COMMENT_ID_RE = /^[a-f0-9]{64}$/;
/** Accepts both 64-char content-addressed hex IDs and legacy CUIDs / IDs. */
export const VALID_COMMENT_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
/** Valid Arweave transaction IDs are 43-char URL-safe base64 strings. */
export const ARWEAVE_TX_ID_RE = /^[A-Za-z0-9_-]{43}$/;

export const CUSTOM_INDEXER_STORAGE_KEY = "rmv_cp_custom_indexer_origin_v1";

export function isContentAddressedCommentId(id) {
  return typeof id === "string" && CONTENT_ADDRESSED_COMMENT_ID_RE.test(id.trim());
}

export function isValidCommentId(id) {
  if (typeof id !== "string") return false;
  const trimmed = id.trim();
  return CONTENT_ADDRESSED_COMMENT_ID_RE.test(trimmed) || VALID_COMMENT_ID_RE.test(trimmed);
}

export function safeArweaveUrl(arweaveTxId, arweaveUrl) {
  const cleanId = typeof arweaveTxId === "string" ? arweaveTxId.trim() : "";
  if (cleanId && ARWEAVE_TX_ID_RE.test(cleanId)) {
    return `https://arweave.net/${encodeURIComponent(cleanId)}`;
  }
  const cleanUrl = typeof arweaveUrl === "string" ? arweaveUrl.trim() : "";
  if (cleanUrl) {
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol === "https:" && parsed.hostname === "arweave.net") {
        return parsed.toString();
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
    const parsed = new URL(val.trim());
    const isLocal =
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
    if (parsed.protocol !== "https:" && !isLocal) return null;
    return parsed.origin;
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
  const parsed = new URL(String(origin).trim());
  const isLocal =
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (parsed.protocol !== "https:" && !isLocal) {
    throw new Error("Indexer URL must use https:// (or http://localhost for local nodes).");
  }
  const clean = parsed.origin;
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
  return String(raw).trim().replace(/\/$/, "");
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

export class CommentProtocolClient {
  constructor(baseUrl = null, defaultAppId = null) {
    this._customBaseUrl = baseUrl;
    this._customAppId = defaultAppId;
  }

  get baseUrl() {
    return this._customBaseUrl || getCommentProtocolApiBase();
  }

  get defaultAppId() {
    return this._customAppId || getRmvAppId();
  }

  url(path) {
    return `${this.baseUrl.replace(/\/$/, "")}${path}`;
  }

  readUrl(path) {
    if (!this._customBaseUrl) {
      const customOrigin = loadCustomIndexerOrigin();
      if (customOrigin) {
        return `${customOrigin.replace(/\/$/, "")}${path}`;
      }
    }
    return this.url(path);
  }

  async fetchThread(targetHash, appId = this.defaultAppId, opts = {}) {
    const params = new URLSearchParams({ appId });
    if (opts?.sort) params.set("sort", opts.sort);
    if (opts?.filter) params.set("filter", opts.filter);
    const res = await fetch(
      this.readUrl(`/api/v1/thread/${encodeURIComponent(targetHash)}?${params.toString()}`),
      { cache: "no-store", signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) {
      const error = new Error(`Thread fetch failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    const data = await res.json();
    return data.comments ?? [];
  }

  async fetchComment(commentId) {
    if (!isValidCommentId(commentId)) {
      throw new Error("Invalid commentId");
    }
    const res = await fetch(
      this.readUrl(`/api/v1/comment/${encodeURIComponent(commentId.trim())}`),
      { cache: "no-store", signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) {
      const error = new Error(`Comment fetch failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }

  async fetchCommentProof(commentId) {
    if (!isValidCommentId(commentId)) {
      throw new Error("Invalid commentId");
    }
    const res = await fetch(
      this.readUrl(`/api/v1/comment/${encodeURIComponent(commentId.trim())}/proof`),
      { cache: "no-store", signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) {
      const error = new Error(`Comment proof fetch failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }

  async postComment({ comment, appId, parentId, accessToken }) {
    if (comment?.body && comment.body.length > MAX_BODY_LENGTH) {
      throw new Error(`Comment exceeds ${MAX_BODY_LENGTH} characters`);
    }
    const cleanParentId = parentId && isValidCommentId(parentId) ? parentId.trim() : null;
    const res = await fetch(this.url("/api/v1/comments"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        appId: appId ?? this.defaultAppId,
        comment,
        ...(cleanParentId ? { parentId: cleanParentId } : {}),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      const error = new Error(err?.error ?? `Comment post failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return res.json();
  }

  async voteComment(commentId, voteType, accessToken, signedVote = null) {
    if (!accessToken) throw new Error("Sign in to vote");
    if (!isValidCommentId(commentId)) {
      throw new Error("Invalid commentId");
    }
    const res = await fetch(
      this.url(`/api/v1/comment/${encodeURIComponent(commentId.trim())}/vote`),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          voteType,
          ...(signedVote ? { signedVote } : {}),
        }),
      },
    );
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      const error = new Error(err?.error ?? `Vote failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
  }

  async prepareForceIncludeComment({ comment, appId, feePayer = null }) {
    const res = await fetch(this.url("/api/v1/force-include/prepare"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        kind: "comment",
        appId: appId ?? this.defaultAppId,
        comment,
        ...(feePayer ? { feePayer } : {}),
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.memoText) {
      const error = new Error(data?.error ?? `Force-include prepare failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return data;
  }

  async ingestForceIncludeTx(txSignature) {
    const res = await fetch(this.url("/api/v1/force-include/ingest"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({ txSignature: String(txSignature || "").trim() }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      const error = new Error(data?.error ?? `Force-include ingest failed (${res.status})`);
      error.status = res.status;
      throw error;
    }
    return {
      ok: true,
      ingestedComments: Array.isArray(data.ingestedComments) ? data.ingestedComments : [],
      ingestedVotes: Array.isArray(data.ingestedVotes) ? data.ingestedVotes : [],
    };
  }
}

export function flattenProtocolRoots(nodes, category = null) {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((n) => {
    const walletStr = typeof n?.authorWallet === "string" ? n.authorWallet : "";
    return {
      _id: n?.id || "",
      author: n?.authorUsername || (walletStr ? walletStr.slice(0, 8) : "anonymous"),
      comment: n?.body || "",
      createdAt: n?.createdAt || "",
      points: Number(n?.score || 0),
      replies: Array.isArray(n?.replies) ? n.replies.map((r) => r?.id).filter(Boolean) : [],
      item: "",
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
    };
  });
}
