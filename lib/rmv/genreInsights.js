/** Static + heuristic “genre intelligence” until aggregate SQL is large enough. */
const GENRE = {
  comedy: {
    topFailure: "pacing in the middle beat",
    topStrength: "emotion / payoff",
    tip: "Front-load one clear joke promise in the first 2 seconds.",
  },
  ads: {
    topFailure: "first 2 seconds (hook + offer clarity)",
    topStrength: "conversion / CTA clarity",
    tip: "Show the product or outcome before the logo.",
  },
  tiktok: {
    topFailure: "pattern interrupt timing",
    topStrength: "hook novelty",
    tip: "Change visual or audio every 1–2 seconds in the open.",
  },
  trailers: {
    topFailure: "stakes clarity",
    topStrength: "emotional swell",
    tip: "State the central conflict as a single sentence early.",
  },
  youtube: {
    topFailure: "title–thumbnail–first frame alignment",
    topStrength: "clarity of value prop",
    tip: "Match spoken hook to the title in the first sentence.",
  },
};

export function getGenreInsight(category) {
  const key = String(category || "youtube").toLowerCase();
  return GENRE[key] || GENRE.youtube;
}
