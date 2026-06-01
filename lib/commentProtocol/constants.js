export const PROTOCOL_NAME = "comment-protocol";
export const COMMENT_SCHEMA = "comment.v1";
export const SIGNATURE_DOMAIN = "COMMENT_PROTOCOL_COMMENT_V1";
export const MAX_BODY_LENGTH = 4000;

export function getRmvAppId() {
  return String(process.env.NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID || "ratemyvideo").trim();
}

export function getCommentProtocolApiBase() {
  const fromEnv = process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL;
  if (typeof fromEnv === "string" && fromEnv.trim()) {
    return fromEnv.trim().replace(/\/$/, "");
  }
  if (process.env.NODE_ENV === "development") {
    return "/api/comment-protocol";
  }
  return "https://commentprotocol.com";
}

export class CommentProtocolClient {
  constructor(baseUrl = getCommentProtocolApiBase(), defaultAppId = getRmvAppId()) {
    this.baseUrl = baseUrl;
    this.defaultAppId = defaultAppId;
  }

  url(path) {
    return `${this.baseUrl.replace(/\/$/, "")}${path}`;
  }

  async fetchThread(targetHash, appId = this.defaultAppId) {
    const res = await fetch(
      this.url(`/api/v1/thread/${encodeURIComponent(targetHash)}?appId=${encodeURIComponent(appId)}`),
    );
    if (!res.ok) throw new Error(`Thread fetch failed (${res.status})`);
    const data = await res.json();
    return data.comments ?? [];
  }

  async fetchComment(commentId) {
    const res = await fetch(this.url(`/api/v1/comment/${encodeURIComponent(commentId)}`));
    if (!res.ok) throw new Error(`Comment fetch failed (${res.status})`);
    return res.json();
  }

  async postComment({ comment, appId, parentId, accessToken }) {
    const res = await fetch(this.url("/api/v1/comments"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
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
    const res = await fetch(this.url(`/api/v1/comment/${encodeURIComponent(commentId)}/vote`), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ voteType }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error ?? `Vote failed (${res.status})`);
    }
  }
}

export function flattenProtocolRoots(nodes, category = "ratemyvideo") {
  return nodes.map((n) => ({
    _id: n.id,
    author: n.authorUsername ?? n.authorWallet.slice(0, 8),
    comment: n.body,
    createdAt: n.createdAt,
    points: n.score,
    replies: n.replies.map((r) => r.id),
    item: "",
    category: category ?? n.categoryTag ?? "ratemyvideo",
  }));
}
