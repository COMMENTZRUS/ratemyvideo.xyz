const DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

function avgScores(reviews) {
  const acc = Object.fromEntries(DIMS.map((d) => [d, { sum: 0, n: 0 }]));
  for (const r of reviews) {
    const sc = r.scores && typeof r.scores === "object" ? r.scores : {};
    if (!sc || typeof sc !== "object") continue;
    for (const d of DIMS) {
      const v = Number(sc[d]);
      if (Number.isFinite(v)) {
        acc[d].sum += v;
        acc[d].n += 1;
      }
    }
  }
  return Object.fromEntries(
    DIMS.map((d) => [d, acc[d].n ? Math.round((acc[d].sum / acc[d].n) * 10) / 10 : null]),
  );
}

function heuristicSummary(reviews) {
  const bodies = reviews.map((r) => String(r.body || "")).filter(Boolean);
  const low = [...reviews]
    .filter((r) => r.scores && typeof r.scores === "object")
    .sort((a, b) => {
      const sa = DIMS.reduce((s, d) => s + (Number(a.scores[d]) || 0), 0);
      const sb = DIMS.reduce((s, d) => s + (Number(b.scores[d]) || 0), 0);
      return sa - sb;
    })
    .slice(0, 5);
  const high = [...reviews]
    .filter((r) => r.scores && typeof r.scores === "object")
    .sort((a, b) => {
      const sa = DIMS.reduce((s, d) => s + (Number(a.scores[d]) || 0), 0);
      const sb = DIMS.reduce((s, d) => s + (Number(b.scores[d]) || 0), 0);
      return sb - sa;
    })
    .slice(0, 5);

  const topIssues = low.length
    ? low.map((r, i) => `Review ${i + 1} (lower composite score): ${String(r.body).slice(0, 220)}${String(r.body).length > 220 ? "…" : ""}`)
    : bodies.slice(0, 3).map((b, i) => `Excerpt ${i + 1}: ${b.slice(0, 200)}${b.length > 200 ? "…" : ""}`);

  const topStrengths = high.length
    ? high.map((r, i) => `Review ${i + 1} (higher composite score): ${String(r.body).slice(0, 220)}${String(r.body).length > 220 ? "…" : ""}`)
    : bodies.slice(3, 6).map((b, i) => `Excerpt ${i + 1}: ${b.slice(0, 200)}${b.length > 200 ? "…" : ""}`);

  const suggested = [
    "Tighten the opening if multiple reviewers flagged hook or clarity.",
    "Re-check pacing in the middle section if emotion scores diverge.",
    "Add a clearer CTA if conversion scores are inconsistent.",
  ];

  const clusters = [
    { label: "Hook / opening", hint: "Correlate with `hook` scores and `keep_watching` responses." },
    { label: "Pacing / structure", hint: "Look for repeated pacing comments across reviews." },
    { label: "Clarity / message", hint: "Cluster comments mentioning confusion or story." },
  ];

  return {
    source: "heuristic",
    topIssues: topIssues.filter(Boolean).slice(0, 5),
    topStrengths: topStrengths.filter(Boolean).slice(0, 5),
    suggestedEdits: suggested,
    clusters,
    averages: avgScores(reviews),
  };
}

async function openAiSummarize(reviews) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const compact = reviews
    .map((r, i) => `--- Review ${i + 1} ---\nScores: ${JSON.stringify(r.scores || {})}\nKeep watching: ${r.keep_watching || r.keepWatching || "n/a"}\n${r.body}`)
    .join("\n\n")
    .slice(0, 24000);

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_SUMMARY_MODEL || "gpt-4o-mini",
      temperature: 0.3,
      messages: [
        {
          role: "system",
          content:
            "You summarize many video reviews for creators. Output strict JSON with keys: topIssues (string array max 5), topStrengths (string array max 5), suggestedEdits (string array max 5), clusters (array of {label, reviewIndices}) for similar feedback groups.",
        },
        { role: "user", content: compact },
      ],
      response_format: { type: "json_object" },
    }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return {
      source: "openai",
      topIssues: parsed.topIssues || [],
      topStrengths: parsed.topStrengths || [],
      suggestedEdits: parsed.suggestedEdits || [],
      clusters: parsed.clusters || [],
      averages: avgScores(reviews),
    };
  } catch {
    return null;
  }
}

export async function summarizeReviewSet(reviews) {
  const ai = await openAiSummarize(reviews);
  if (ai) return ai;
  return heuristicSummary(reviews);
}
