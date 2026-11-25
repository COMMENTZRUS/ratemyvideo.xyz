const SCORE_DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

function formatSeconds(totalSec) {
  const sec = Math.max(1, Math.round(Number(totalSec) || 10));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function buildEditSuggestions(reviews, hookSeconds = 10) {
  const dims = {};
  for (const d of SCORE_DIMS) dims[d] = { sum: 0, n: 0 };
  for (const r of reviews || []) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    for (const d of SCORE_DIMS) {
      const v = Number(sc[d]);
      if (Number.isFinite(v) && v > 0) {
        dims[d].sum += v;
        dims[d].n += 1;
      }
    }
  }
  const averages = Object.fromEntries(
    SCORE_DIMS.map((d) => [d, dims[d].n ? Math.round((dims[d].sum / dims[d].n) * 100) / 100 : null]),
  );

  const scoredDims = SCORE_DIMS.filter((d) => averages[d] !== null);
  if (!scoredDims.length) {
    return {
      averages,
      suggestions: ["Collect at least one scored review to generate edit suggestions."],
      hookWindowSeconds: hookSeconds,
    };
  }

  const weakest = [...scoredDims].sort((a, b) => averages[a] - averages[b])[0];
  const s = [];
  if (averages.hook !== null && averages.hook < 3.5) {
    s.push(
      `Tighten 0:00–${formatSeconds(hookSeconds)}: reviewers scored hook low — try a clearer promise or faster visual beat.`,
    );
  }
  if (averages.pacing !== null && averages.pacing < 3.5) {
    s.push("Cut or compress the slowest middle section; pacing scored below target.");
  }
  if (averages.clarity !== null && averages.clarity < 3.5) {
    s.push("Add one explicit line stating who this is for and what changes after watching.");
  }
  if (averages.emotion !== null && averages.emotion < 3.5) {
    s.push("Bring an emotional beat earlier (face, reaction, or music swell) before the CTA.");
  }
  if (averages.conversion !== null && averages.conversion < 3.5) {
    s.push("Isolate the CTA on a clean frame with one verb and one clear outcome.");
  }
  if (!s.length) {
    s.push(`Lowest relative dimension: ${weakest} (${averages[weakest]}/5). Polish that axis first based on written comments.`);
  }
  return { averages, suggestions: s.slice(0, 8), hookWindowSeconds: hookSeconds };
}
