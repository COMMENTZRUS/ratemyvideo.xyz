import { getCommentProtocolServerOrigin } from "./constants.js";

export async function fetchCommentProof(commentId) {
  if (!commentId) return null;
  const base = getCommentProtocolServerOrigin();
  try {
    const res = await fetch(`${base}/api/v1/comment/${encodeURIComponent(commentId)}/proof`, {
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
