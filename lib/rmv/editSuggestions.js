import { SCORE_DIMS } from "@/lib/db/repositories";

export function buildEditSuggestions(reviews, hookSeconds = 10) {
  const dims = {};
  for (const d of SCORE_DIMS) dims[d] = { sum: 0, n: 0 };
  for (const r of reviews || []) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    for (const d of SCORE_DIMS) {
      const v = Number(sc[d]);
      if (Number.isFinite(v)) {
        dims[d].sum += v;
        dims[d].n += 1;
      }
    }
  }
  const averages = Object.fromEntries(
    SCORE_DIMS.map((d) => [d, dims[d].n ? dims[d].sum / dims[d].n : null]),
  );
  const weakest = [...SCORE_DIMS].sort((a, b) => (averages[a] ?? 99) - (averages[b] ?? 99))[0];
  const s = [];
  if ((averages.hook ?? 5) < 3.5) {
    s.push(`Tighten 0:00–0:0${Math.min(9, hookSeconds)}: reviewers scored hook low — try a clearer promise or visual change.`);
  }
  if ((averages.pacing ?? 5) < 3.5) {
    s.push("Cut or compress the slowest middle section; pacing scored below peers.");
  }
  if ((averages.clarity ?? 5) < 3.5) {
    s.push("Add one explicit line stating who this is for and what changes after watching.");
  }
  if ((averages.emotion ?? 5) < 3.5) {
    s.push("Bring an emotional beat earlier (face, reaction, or music swell) before the CTA.");
  }
  if ((averages.conversion ?? 5) < 3.5) {
    s.push("Isolate CTA on a clean frame with one verb + one outcome.");
  }
  if (!s.length) {
    s.push(`Lowest relative dimension: ${weakest}. Polish that axis first based on written comments.`);
  }
  return { averages, suggestions: s.slice(0, 8), hookWindowSeconds: hookSeconds };
}
