import { getCommentProtocolServerOrigin } from "./constants.js";
import { sanitizeDisplayName } from "../api/validation.js";

const HANDLE_SYNC_TIMEOUT_MS = 3_000;

function getHandleSyncSecret() {
  return String(
    process.env.L2_RANKING_SYNC_SECRET ||
      process.env.COMMENT_PROTOCOL_HANDLE_SYNC_SECRET ||
      "",
  ).trim();
}

/**
 * Server-to-server batch lookup of Comment Protocol public usernames by email or wallet.
 * Never throws and never exposes emails publicly; returns `{ byEmail, byWallet }`.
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
    return { byEmail: {}, byWallet: {} };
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
    if (!res.ok) return { byEmail: {}, byWallet: {} };
    const data = await res.json().catch(() => null);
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
    return { byEmail, byWallet };
  } catch {
    return { byEmail: {}, byWallet: {} };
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
