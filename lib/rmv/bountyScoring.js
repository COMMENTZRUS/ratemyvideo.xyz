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

export const PLATFORM_FEE_BPS = 350; // 3.5% platform fee on each bounty
export const PLATFORM_FEE_PERCENT = 3.5;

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
 * Compute per-winner payout cents without ever exceeding totalEscrowCents.
 */
export function distributeEscrowCents(totalEscrowCents, winnerCount) {
  const total = Math.max(0, Math.floor(Number(totalEscrowCents || 0)));
  const count = Math.max(1, Math.floor(Number(winnerCount || 1)));
  if (total < count) return [];
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from({ length: count }, (_, idx) => base + (idx < remainder ? 1 : 0));
}

/**
 * Applies the 3.5% platform fee and splits the remaining net pool across winners.
 */
export function distributeBountyNetOfFee(grossAmountCents, winnerCount, feeBps = PLATFORM_FEE_BPS) {
  const split = computeBountyFeeSplit(grossAmountCents, feeBps);
  const shares = distributeEscrowCents(split.netPoolCents, winnerCount);
  return { ...split, shares };
}
