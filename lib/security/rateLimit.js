const buckets = new Map();
const MAX_BUCKETS = 10_000;
let lastSweepMs = 0;

function sweepExpired(nowMs) {
  // Always sweep expired entries periodically or when map grows large
  if (buckets.size < 2000 && nowMs - lastSweepMs < 30_000) return;
  lastSweepMs = nowMs;
  for (const [k, entry] of buckets.entries()) {
    if (entry.resetAt <= nowMs) {
      buckets.delete(k);
    }
  }
  // Hard cap to prevent OOM under key-flooding attacks
  if (buckets.size > MAX_BUCKETS) {
    const excess = buckets.size - MAX_BUCKETS;
    let removed = 0;
    for (const k of buckets.keys()) {
      buckets.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

/**
 * In-process sliding-window rate limiter with hard memory ceiling.
 * Note: For multi-instance horizontal scale, pair with Redis/Upstash.
 */
export function checkRateLimit(key, limit = 120, windowMs = 60_000) {
  const nowMs = Date.now();
  sweepExpired(nowMs);
  const window = Math.floor(nowMs / windowMs);
  const k = `${key}:${window}`;
  const existing = buckets.get(k);
  const count = (existing?.count || 0) + 1;
  buckets.set(k, { count, resetAt: (window + 1) * windowMs });
  return count <= limit;
}

export function resetRateLimitsForTests() {
  buckets.clear();
}
