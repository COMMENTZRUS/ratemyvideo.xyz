const buckets = new Map();

function prune(nowWindow) {
  if (buckets.size < 8000) return;
  const minW = nowWindow - 2;
  for (const k of buckets.keys()) {
    const w = Number(k.split(":").pop());
    if (Number.isFinite(w) && w < minW) buckets.delete(k);
  }
}

export function checkRateLimit(key, limit = 120, windowMs = 60_000) {
  const window = Math.floor(Date.now() / windowMs);
  const k = `${key}:${window}`;
  const c = (buckets.get(k) || 0) + 1;
  buckets.set(k, c);
  prune(window);
  return c <= limit;
}
