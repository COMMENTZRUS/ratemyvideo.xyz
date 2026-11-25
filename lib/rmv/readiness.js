const SCORE_DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

/** Single 0-100 "video readiness" score from structured reviews. */
export function computeVideoReadiness(reviews) {
  if (!reviews?.length) {
    return {
      score: null,
      label: "insufficient_data",
      recommendation: "Collect at least one scored review to compute readiness.",
      dimensionsUsed: SCORE_DIMS,
    };
  }
  let sum = 0;
  let n = 0;
  let yes = 0;
  for (const r of reviews) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    let rowSum = 0;
    let rowDims = 0;
    for (const d of SCORE_DIMS) {
      const v = Number(sc[d]);
      if (Number.isFinite(v) && v >= 1 && v <= 5) {
        rowSum += v;
        rowDims += 1;
      }
    }
    if (rowDims > 0) {
      sum += rowSum / (5 * rowDims);
      n += 1;
    }
    if (String(r.keep_watching || r.keepWatching || "").toLowerCase() === "yes") yes += 1;
  }

  if (n === 0) {
    return {
      score: null,
      label: "insufficient_data",
      recommendation: "Collect at least one review with dimension scores to compute readiness.",
      dimensionsUsed: SCORE_DIMS,
    };
  }

  const base = (sum / n) * 80;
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
        ? "Signals look strong for a publish candidate; validate with a small distribution test."
        : label === "needs_work"
          ? "Address top issues from reviewer summaries before promoting."
          : "Iterate on hook and clarity using reviewer comments.",
    dimensionsUsed: SCORE_DIMS,
  };
}
