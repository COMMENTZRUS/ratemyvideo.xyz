export const PROTOCOL_NAME = "comment-protocol";
export const COMMENT_SCHEMA = "comment.v1";
export const SIGNATURE_DOMAIN = "COMMENT_PROTOCOL_COMMENT_V1";
export const MAX_BODY_LENGTH = 4000;

export function getRmvAppId() {
  return String(process.env.NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID || "ratemyvideo").trim();
}

/** Absolute upstream URL for server-side fetches (never relative). */
export function getCommentProtocolServerOrigin() {
  const raw =
    process.env.COMMENT_PROTOCOL_API_URL ||
    process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ||
    "https://commentprotocol.com";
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

  async fetchThread(targetHash, appId = this.defaultAppId) {
    const res = await fetch(
      this.url(`/api/v1/thread/${encodeURIComponent(targetHash)}?appId=${encodeURIComponent(appId)}`),
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) throw new Error(`Thread fetch failed (${res.status})`);
    const data = await res.json();
    return data.comments ?? [];
  }

  async fetchComment(commentId) {
    const res = await fetch(this.url(`/api/v1/comment/${encodeURIComponent(commentId)}`), {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Comment fetch failed (${res.status})`);
    return res.json();
  }

  async postComment({ comment, appId, parentId, accessToken }) {
    if (comment?.body && comment.body.length > MAX_BODY_LENGTH) {
      throw new Error(`Comment exceeds ${MAX_BODY_LENGTH} characters`);
    }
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
        ...(parentId ? { parentId } : {}),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error ?? `Comment post failed (${res.status})`);
    }
    return res.json();
  }

  async voteComment(commentId, voteType, accessToken) {
    if (!accessToken) throw new Error("Sign in to vote");
    const res = await fetch(this.url(`/api/v1/comment/${encodeURIComponent(commentId)}/vote`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ voteType }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error ?? `Vote failed (${res.status})`);
    }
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
    };
  });
}
