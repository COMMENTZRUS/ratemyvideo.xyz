import { createHash } from "node:crypto";

const SCORE_KEYS = ["clarity", "conversion", "emotion", "hook", "pacing"];

function canonicalScores(scores) {
  let obj = scores;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      obj = {};
    }
  }
  const src = obj && typeof obj === "object" ? obj : {};
  const out = {};
  for (const k of SCORE_KEYS) {
    const v = Number(src[k]);
    if (Number.isFinite(v)) out[k] = v;
  }
  return out;
}

function canonicalIso(ts) {
  if (!ts) return "";
  const d = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(d.getTime()) ? String(ts) : d.toISOString();
}

export function buildFeedbackProofPayload({
  reviewId,
  reviewerUserId,
  body,
  scores,
  keepWatching,
  createdAt,
}) {
  const normalizedBody = String(body || "").trim();
  const bodySha256 = createHash("sha256").update(normalizedBody, "utf8").digest("hex");
  return {
    v: 2,
    reviewId: String(reviewId || ""),
    reviewerUserId: String(reviewerUserId || ""),
    bodySha256,
    bodyLength: normalizedBody.length,
    scores: canonicalScores(scores),
    keepWatching: String(keepWatching || "").toLowerCase(),
    createdAt: canonicalIso(createdAt),
  };
}

export function hashFeedbackProof(payload) {
  return createHash("sha256").update(JSON.stringify(payload), "utf8").digest("hex");
}
