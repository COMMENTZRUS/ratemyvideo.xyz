/** Lightweight anti-spam / quality heuristic (not ML). */
export function scoreReviewQuality({ body, scores }) {
  const len = String(body || "").trim().length;
  let q = 0.4;
  if (len >= 80) q += 0.25;
  if (len >= 200) q += 0.15;
  if (scores && typeof scores === "object") {
    const vals = Object.values(scores).filter((v) => Number.isFinite(Number(v)));
    if (vals.length >= 3) q += 0.1;
    const allMid = vals.length && vals.every((v) => Number(v) === 3);
    if (allMid && len < 60) q -= 0.15;
  }
  return { quality: Math.min(1, Math.max(0, Math.round(q * 100) / 100)), flags: len < 40 ? ["short_text"] : [] };
}
