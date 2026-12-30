import { getCommentProtocolServerOrigin } from "./constants.js";
import { sanitizeDisplayName } from "../api/validation.js";

const HANDLE_SYNC_TIMEOUT_MS = 3_000;
export const HANDLE_SYNC_NEGATIVE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_CACHE_ENTRIES = 10_000;
const checkedCache = new Map();

function getHandleSyncSecret() {
  return String(
    process.env.L2_RANKING_SYNC_SECRET ||
      process.env.COMMENT_PROTOCOL_HANDLE_SYNC_SECRET ||
      "",
  ).trim();
}

/** True when server-to-server Comment Protocol handle sync credentials are configured. */
export function isHandleSyncConfigured() {
  return Boolean(getHandleSyncSecret());
}

function sweepCheckedCache(nowMs) {
  if (checkedCache.size < MAX_CACHE_ENTRIES) return;
  for (const [k, exp] of checkedCache.entries()) {
    if (exp <= nowMs) checkedCache.delete(k);
  }
  while (checkedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = checkedCache.keys().next().value;
    if (oldest === undefined) break;
    checkedCache.delete(oldest);
  }
}

/**
 * Returns true if this user's Comment Protocol handle was already checked within the last 24h
 * (either in Postgres `handle_sync_checked_at` or in-process negative cache).
 */
export function isHandleSyncRecentlyChecked(userId, dbCheckedAt = null, nowMs = Date.now()) {
  if (dbCheckedAt) {
    const ts = dbCheckedAt instanceof Date ? dbCheckedAt.getTime() : Date.parse(String(dbCheckedAt));
    if (Number.isFinite(ts) && nowMs - ts < HANDLE_SYNC_NEGATIVE_TTL_MS) {
      return true;
    }
  }
  const key = String(userId || "").trim();
  if (!key) return true;
  const exp = checkedCache.get(key);
  if (exp && exp > nowMs) return true;
  if (exp) checkedCache.delete(key);
  return false;
}

/** Checks Upstash Redis 24h negative cache when configured, falling back to in-memory/DB check. */
export async function isHandleSyncCachedAsync(userId, dbCheckedAt = null, nowMs = Date.now()) {
  if (isHandleSyncRecentlyChecked(userId, dbCheckedAt, nowMs)) return true;
  const key = String(userId || "").trim();
  const restUrl = String(process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/$/, "");
  const restToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (!key || !restUrl || !restToken) return false;
  try {
    const res = await fetch(`${restUrl}/get/${encodeURIComponent(`rmv:hsync:${key}`)}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${restToken}` },
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    if (data?.result) {
      sweepCheckedCache(nowMs);
      checkedCache.set(key, nowMs + HANDLE_SYNC_NEGATIVE_TTL_MS);
      return true;
    }
  } catch {
    // ignore cache read failures
  }
  return false;
}

/**
 * Filters up to 30 candidate handle-sync items concurrently via `Promise.all`
 * against the local negative cache and Upstash Redis without pre-marking them checked.
 */
export async function filterUncachedHandleSyncUsers(items = [], nowMs = Date.now()) {
  const capped = (Array.isArray(items) ? items : []).slice(0, 30);
  if (!capped.length) return [];
  const checks = await Promise.all(
    capped.map(async (item) => ({
      item,
      cached: await isHandleSyncCachedAsync(item.userId, item.checkedAt, nowMs),
    })),
  );
  return checks.filter((entry) => !entry.cached).map((entry) => entry.item);
}

/** Marks a user ID as checked in both the in-process 24h cache and Upstash Redis (if configured). */
export function markHandleSyncChecked(userId, nowMs = Date.now()) {
  const key = String(userId || "").trim();
  if (!key) return;
  sweepCheckedCache(nowMs);
  checkedCache.set(key, nowMs + HANDLE_SYNC_NEGATIVE_TTL_MS);

  const restUrl = String(process.env.UPSTASH_REDIS_REST_URL || "").trim().replace(/\/$/, "");
  const restToken = String(process.env.UPSTASH_REDIS_REST_TOKEN || "").trim();
  if (restUrl && restToken) {
    const ttlSec = Math.floor(HANDLE_SYNC_NEGATIVE_TTL_MS / 1000);
    void fetch(`${restUrl}/set/${encodeURIComponent(`rmv:hsync:${key}`)}/1/EX/${ttlSec}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${restToken}` },
      signal: AbortSignal.timeout(1200),
    }).catch(() => {});
  }
}

export function resetHandleSyncCacheForTests() {
  checkedCache.clear();
}

/**
 * Server-to-server batch lookup of Comment Protocol public usernames by email or wallet.
 * Never throws and never exposes emails publicly; returns `{ ok, byEmail, byWallet }`.
 */
export async function resolveCommentProtocolHandles({ emails = [], wallets = [] } = {}) {
  const secret = getHandleSyncSecret();
  const cleanEmails = Array.from(
    new Set(
      (Array.isArray(emails) ? emails : [])
        .map((e) => String(e || "").trim().toLowerCase())
        .filter((e) => e.includes("@") && e.length <= 254),
    ),
  ).slice(0, 50);
  const cleanWallets = Array.from(
    new Set(
      (Array.isArray(wallets) ? wallets : [])
        .map((w) => String(w || "").trim())
        .filter((w) => w.length >= 20 && w.length <= 64),
    ),
  ).slice(0, 50);

  if (!secret || (cleanEmails.length === 0 && cleanWallets.length === 0)) {
    return { ok: false, byEmail: {}, byWallet: {} };
  }

  try {
    const origin = getCommentProtocolServerOrigin();
    const res = await fetch(`${origin}/api/v1/users/resolve-handles`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ emails: cleanEmails, wallets: cleanWallets }),
      redirect: "manual",
      signal: AbortSignal.timeout(HANDLE_SYNC_TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, byEmail: {}, byWallet: {} };
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return { ok: false, byEmail: {}, byWallet: {} };
    }
    const byEmail = {};
    const byWallet = {};
    if (data?.byEmail && typeof data.byEmail === "object") {
      for (const [k, v] of Object.entries(data.byEmail)) {
        const safe = sanitizeDisplayName(String(v || ""));
        if (safe) byEmail[k.toLowerCase()] = safe;
      }
    }
    if (data?.byWallet && typeof data.byWallet === "object") {
      for (const [k, v] of Object.entries(data.byWallet)) {
        const safe = sanitizeDisplayName(String(v || ""));
        if (safe) byWallet[k] = safe;
      }
    }
    return { ok: true, byEmail, byWallet };
  } catch {
    return { ok: false, byEmail: {}, byWallet: {} };
  }
}

export async function resolveSingleCommentProtocolHandle({ email = "", wallet = "" } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanWallet = String(wallet || "").trim();
  if (!cleanEmail && !cleanWallet) return "";
  const { byEmail, byWallet } = await resolveCommentProtocolHandles({
    emails: cleanEmail ? [cleanEmail] : [],
    wallets: cleanWallet ? [cleanWallet] : [],
  });
  return (cleanEmail && byEmail[cleanEmail]) || (cleanWallet && byWallet[cleanWallet]) || "";
}
