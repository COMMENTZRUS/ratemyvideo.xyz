import { getCommentProtocolApiBase } from "./constants.js";

export async function fetchCommentProof(commentId) {
  if (!commentId) return null;
  const base = getCommentProtocolApiBase();
  try {
    const res = await fetch(`${base}/api/v1/comment/${encodeURIComponent(commentId)}/proof`, {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
