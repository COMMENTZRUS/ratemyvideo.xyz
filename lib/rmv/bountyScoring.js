function parseScores(val) {
  if (val && typeof val === "object") return val;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Score a peer review for bounty ranking based on completeness, constructiveness, and reviewer credibility.
 * Deliberately does NOT reward giving 5/5 scores (which incentivizes Sybil spam).
 */
export function scoreReview(row, credibilityScore = 0) {
  const s = parseScores(row.scores);
  const dims = ["hook", "pacing", "clarity", "emotion", "conversion"];
  const filledValues = dims
    .map((d) => Number(s[d]))
    .filter((v) => Number.isFinite(v) && v >= 1 && v <= 5);
  const completeness = filledValues.length / dims.length;

  const distinctScores = new Set(filledValues).size;
  const differentiation = filledValues.length >= 3 ? Math.min(1, distinctScores / 3) : 0;

  const text = String(row.body || "").trim();
  const words = text.split(/\s+/).filter((w) => w.length >= 2);
  const uniqueWords = new Set(words.map((w) => w.toLowerCase()));
  const lexicalDiversity = words.length > 0 ? uniqueWords.size / words.length : 0;
  const lengthScore = Math.min(1, words.length / 60);
  const depth = lengthScore * (0.4 + 0.6 * lexicalDiversity);

  const keepWatchingBonus = ["yes", "maybe", "no"].includes(
    String(row.keep_watching || row.keepWatching || "").toLowerCase(),
  )
    ? 1
    : 0;

  const cred = Math.min(1, Math.max(0, Number(credibilityScore || 0) / 100));

  return (
    depth * 0.45 +
    completeness * 0.25 +
    differentiation * 0.1 +
    keepWatchingBonus * 0.05 +
    cred * 0.15
  );
}

/**
 * Ranks reviews by AI quality/effort score first, then applies any creator manual re-ranking
 * (`creatorOrderedIds` passed at Finish Campaign time, or persisted `creator_rank` / `creatorRank`).
 * Guarantees deterministic ordering and preserves both `ai_rank` and `final_rank` (1-based).
 */
export function rankReviewsForBounty(reviews = [], creatorOrderedIds = null) {
  if (!Array.isArray(reviews) || reviews.length === 0) return [];

  const withAiScores = reviews.map((r, originalIndex) => ({
    ...r,
    _originalIndex: originalIndex,
    ranking_score: scoreReview(r, r.credibility_score ?? r.credibilityScore ?? 0),
  }));

  const aiSorted = [...withAiScores].sort((a, b) =>
    b.ranking_score !== a.ranking_score
      ? b.ranking_score - a.ranking_score
      : a._originalIndex - b._originalIndex,
  );
  const aiRankMap = new Map();
  aiSorted.forEach((row, idx) => {
    if (row.id) aiRankMap.set(row.id, idx + 1);
  });

  const explicitOrder = new Map();
  if (Array.isArray(creatorOrderedIds) && creatorOrderedIds.length > 0) {
    let rank = 1;
    for (const rawId of creatorOrderedIds) {
      const cleanId = String(rawId || "").trim();
      if (cleanId && !explicitOrder.has(cleanId)) {
        explicitOrder.set(cleanId, rank);
        rank += 1;
      }
    }
  }

  const finalSorted = [...withAiScores].sort((a, b) => {
    const aExplicit = explicitOrder.size > 0 ? explicitOrder.get(a.id) : null;
    const bExplicit = explicitOrder.size > 0 ? explicitOrder.get(b.id) : null;
    const aStored = Number(a.creator_rank ?? a.creatorRank);
    const bStored = Number(b.creator_rank ?? b.creatorRank);

    const aCreator =
      aExplicit ?? (Number.isInteger(aStored) && aStored > 0 ? aStored : Number.POSITIVE_INFINITY);
    const bCreator =
      bExplicit ?? (Number.isInteger(bStored) && bStored > 0 ? bStored : Number.POSITIVE_INFINITY);

    if (aCreator !== bCreator) return aCreator - bCreator;
    if (b.ranking_score !== a.ranking_score) return b.ranking_score - a.ranking_score;
    return a._originalIndex - b._originalIndex;
  });

  return finalSorted.map((row, idx) => {
    const { _originalIndex, ...rest } = row;
    void _originalIndex;
    return {
      ...rest,
      ai_rank: aiRankMap.get(row.id) ?? idx + 1,
      final_rank: idx + 1,
    };
  });
}

export const PLATFORM_FEE_BPS = 350; // 3.5% platform fee on each bounty
export const PLATFORM_FEE_PERCENT = 3.5;
export const SPLIT_MODES = ["equal", "weighted"];
export const WEIGHTED_TOP_MULTIPLIER = 3;
export const WEIGHTED_BOTTOM_MULTIPLIER = 1 / 3;

export function normalizeSplitMode(raw) {
  return String(raw || "").trim().toLowerCase() === "weighted" ? "weighted" : "equal";
}

/**
 * Splits a gross bounty amount (in USD cents) into the 3.5% platform fee and net commenter payout pool.
 * Guarantees feeCents + netPoolCents === grossCents.
 */
export function computeBountyFeeSplit(grossAmountCents, feeBps = PLATFORM_FEE_BPS) {
  const grossCents = Math.max(0, Math.floor(Number(grossAmountCents || 0)));
  const bps = Math.min(10_000, Math.max(0, Math.floor(Number(feeBps) || 0)));
  if (grossCents <= 0) {
    return { grossCents: 0, feeCents: 0, netPoolCents: 0, feeBps: bps };
  }
  const feeCents = Math.min(grossCents, Math.round((grossCents * bps) / 10_000));
  const netPoolCents = Math.max(0, grossCents - feeCents);
  return { grossCents, feeCents, netPoolCents, feeBps: bps };
}

/**
 * Computes normalized per-rank payout weights for `winnerCount` winners.
 * - `equal`: every winner gets weight 1.0 (equal share).
 * - `weighted`: monotonic rank curve where rank #1 receives ~3x the average payout
 *   and rank #N (last in the top pool) receives ~1/3 of the average payout (9:1 ratio).
 *   For N >= 5, solves (1/N) * sum(u_i^k) = 1/4 via bisection so mean(w) === 1.0 exactly,
 *   guaranteeing w[0] === 3.0 and w[N-1] === 1/3.
 *   For N === 4 (where 3*(1/4) + 3*(1/3)/4 === 1.0 makes bisection diverge), uses a smooth
 *   strictly-decreasing convex curve [3.0, ..., 1/3] normalized to sum N so #1 > #2 > #3 > #4.
 */
export function computeRankWeights(winnerCount, splitMode = "equal") {
  const count = Math.max(1, Math.floor(Number(winnerCount || 1)));
  if (normalizeSplitMode(splitMode) !== "weighted" || count === 1) {
    return Array.from({ length: count }, () => 1);
  }
  if (count === 2) {
    // Preserve exact 9:1 ratio between #1 and #2
    return [WEIGHTED_TOP_MULTIPLIER, WEIGHTED_BOTTOM_MULTIPLIER];
  }
  if (count === 3) {
    // Preserve exact 9:1 ratio between #1 and #3 with 1x midpoint
    return [WEIGHTED_TOP_MULTIPLIER, 1, WEIGHTED_BOTTOM_MULTIPLIER];
  }

  const u = Array.from({ length: count }, (_, idx) => (count - 1 - idx) / (count - 1));
  const span = WEIGHTED_TOP_MULTIPLIER - WEIGHTED_BOTTOM_MULTIPLIER;

  const smoothNormalizedFallback = () => {
    const raw = u.map((val) => WEIGHTED_BOTTOM_MULTIPLIER + span * Math.pow(val, 4));
    const rawSum = raw.reduce((acc, w) => acc + w, 0);
    return raw.map((w) => (w * count) / rawSum);
  };

  if (count === 4) {
    return smoothNormalizedFallback();
  }

  // Solve mean(u_i^k) === 0.25 so mean(1/3 + (8/3)*u_i^k) === 1.0
  let lo = 0;
  let hi = 500;
  for (let iter = 0; iter < 56; iter += 1) {
    const mid = (lo + hi) / 2;
    let sum = 0;
    for (let i = 0; i < count; i += 1) {
      sum += Math.pow(u[i], mid);
    }
    if (sum / count > 0.25) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const k = (lo + hi) / 2;
  if (k >= 499) {
    return smoothNormalizedFallback();
  }
  return u.map((val) => WEIGHTED_BOTTOM_MULTIPLIER + span * Math.pow(val, k));
}

/**
 * Compute per-winner payout cents without ever exceeding totalEscrowCents.
 * Supports `equal` (even split) and `weighted` (rank-weighted 3x avg -> 1/3 avg).
 * Always guarantees sum(shares) === totalEscrowCents and monotonically non-increasing order.
 */
export function distributeEscrowCents(totalEscrowCents, winnerCount, splitMode = "equal") {
  const total = Math.max(0, Math.floor(Number(totalEscrowCents || 0)));
  const count = Math.max(1, Math.floor(Number(winnerCount || 1)));
  if (total < count) return [];

  if (normalizeSplitMode(splitMode) !== "weighted" || count === 1) {
    const base = Math.floor(total / count);
    const remainder = total - base * count;
    return Array.from({ length: count }, (_, idx) => base + (idx < remainder ? 1 : 0));
  }

  const weights = computeRankWeights(count, "weighted");
  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  const exactShares = weights.map((w) => (total * w) / weightSum);
  const floors = exactShares.map((val) => Math.max(1, Math.floor(val)));
  let assigned = floors.reduce((acc, c) => acc + c, 0);

  if (assigned < total) {
    let rem = total - assigned;
    const order = exactShares
      .map((val, idx) => ({ idx, frac: val - floors[idx] }))
      .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));
    for (let i = 0; i < order.length && rem > 0; i += 1) {
      floors[order[i].idx] += 1;
      rem -= 1;
    }
  } else if (assigned > total) {
    // Only possible if clamping floor to >= 1 pushed sum over total (very small pools)
    let excess = assigned - total;
    for (let i = count - 1; i >= 0 && excess > 0; i -= 1) {
      const canTake = Math.min(excess, Math.max(0, floors[i] - 1));
      floors[i] -= canTake;
      excess -= canTake;
    }
  }

  // Sort descending to preserve strict monotonic rank ordering after cent rounding
  floors.sort((a, b) => b - a);
  return floors;
}

/**
 * Applies the 3.5% platform fee and splits the remaining net pool across winners.
 */
export function distributeBountyNetOfFee(
  grossAmountCents,
  winnerCount,
  feeBps = PLATFORM_FEE_BPS,
  splitMode = "equal",
) {
  const mode = normalizeSplitMode(splitMode);
  const split = computeBountyFeeSplit(grossAmountCents, feeBps);
  const shares = distributeEscrowCents(split.netPoolCents, winnerCount, mode);
  const count = Math.max(1, Math.floor(Number(winnerCount || 1)));
  return {
    ...split,
    splitMode: mode,
    shares,
    averagePayoutCents: Math.round(split.netPoolCents / count),
    topPayoutCents: shares[0] ?? 0,
    bottomPayoutCents: shares.length > 0 ? shares[shares.length - 1] : 0,
  };
}
