import { SCORE_DIMS } from "@/lib/db/repositories";

/** Single 0–100 “video readiness” from structured reviews (MVP heuristic). */
export function computeVideoReadiness(reviews) {
  if (!reviews?.length) {
    return {
      score: null,
      label: "insufficient_data",
      recommendation: "Collect at least one review with scores to compute readiness.",
    };
  }
  let sum = 0;
  let n = 0;
  let yes = 0;
  for (const r of reviews) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    const t = SCORE_DIMS.reduce((s, d) => s + (Number(sc[d]) || 0), 0);
    if (t > 0) {
      sum += t / (5 * SCORE_DIMS.length);
      n += 1;
    }
    if (String(r.keep_watching || "").toLowerCase() === "yes") yes += 1;
  }
  const base = n ? (sum / n) * 80 : 40;
  const keepBoost = Math.min(20, (yes / reviews.length) * 20);
  const score = Math.round(Math.min(100, Math.max(0, base + keepBoost)));
  let label = "iterate";
  if (score >= 82) label = "publish_candidate";
  else if (score >= 65) label = "strong";
  else if (score < 45) label = "needs_work";
  return {
    score,
    label,
    recommendation:
      label === "publish_candidate"
        ? "Signals look strong for a publish candidate; still validate on your real distribution channel."
        : label === "needs_work"
          ? "Address top issues from summaries before spending on distribution."
          : "Iterate on hook and clarity using reviewer comments.",
    dimensionsUsed: SCORE_DIMS,
  };
}
