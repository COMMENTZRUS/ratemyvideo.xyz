import { createHash } from "crypto";

export function buildFeedbackProofPayload({ reviewId, reviewerUserId, body, scores, keepWatching, createdAt }) {
  return {
    reviewId,
    reviewerUserId,
    bodyLength: String(body || "").length,
    scores: scores || {},
    keepWatching: keepWatching || "",
    createdAt: createdAt || new Date().toISOString(),
  };
}

export function hashFeedbackProof(payload) {
  return createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}
