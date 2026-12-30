const buckets = new Map();
const MAX_BUCKETS = 10_000;
let lastSweepMs = 0;

function sweepExpired(nowMs) {
  if (buckets.size < 2000 && nowMs - lastSweepMs < 30_000) return;
  lastSweepMs = nowMs;
  for (const [k, entry] of buckets.entries()) {
    if (entry.resetAt <= nowMs) {
      buckets.delete(k);
    }
  }
  if (buckets.size > MAX_BUCKETS) {
    const excess = buckets.size - MAX_BUCKETS;
    // Evict lowest-count entries first so high-count attack buckets are never FIFO-evicted.
    const sortedByCount = Array.from(buckets.entries()).sort((a, b) => a[1].count - b[1].count);
    for (let i = 0; i < excess && i < sortedByCount.length; i += 1) {
      buckets.delete(sortedByCount[i][0]);
    }
  }
}

/**
 * Synchronous in-process fixed-window rate limiter with hard memory ceiling.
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

/**
 * Distributed rate limiter: uses Upstash Redis REST API when UPSTASH_REDIS_REST_URL +
 * UPSTASH_REDIS_REST_TOKEN are configured, and falls back gracefully to in-memory limiting.
 */
export async function checkRateLimitAsync(key, limit = 120, windowMs = 60_000) {
  const restUrl = String(process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/$/, "");
  const restToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (!restUrl || !restToken) {
    return checkRateLimit(key, limit, windowMs);
  }

  const window = Math.floor(Date.now() / windowMs);
  const redisKey = `rmv:rl:${key}:${window}`;
  try {
    const res = await fetch(`${restUrl}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${restToken}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(1500),
      body: JSON.stringify([
        ["INCR", redisKey],
        ["PEXPIRE", redisKey, String(windowMs + 5000), "NX"],
      ]),
    });
    if (!res.ok) return checkRateLimit(key, limit, windowMs);
    const data = await res.json();
    const count = Number(data?.[0]?.result);
    if (!Number.isFinite(count)) return checkRateLimit(key, limit, windowMs);
    return count <= limit;
  } catch {
    return checkRateLimit(key, limit, windowMs);
  }
}

export function resetRateLimitsForTests() {
  buckets.clear();
}
