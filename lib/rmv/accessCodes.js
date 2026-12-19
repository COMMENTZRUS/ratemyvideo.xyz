import crypto from "node:crypto";
import { signSessionToken, verifySessionToken } from "../auth/sessionToken.js";

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const UNLOCK_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days once redeemed

/**
 * Generates a human-friendly one-time access code in the format `RMV-XXXX-XXXX`
 * (~40 bits of entropy across 8 unambiguous Crockford-style characters).
 */
export function generateOneTimeAccessCode() {
  const bytes = crypto.randomBytes(8);
  let raw = "";
  for (let i = 0; i < 8; i += 1) {
    raw += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `RMV-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

/**
 * Normalizes user-entered access codes (strips whitespace/dashes, uppercases, removes optional RMV prefix).
 */
export function normalizeAccessCode(raw) {
  const cleaned = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  if (cleaned.startsWith("RMV") && cleaned.length === 11) {
    return cleaned.slice(3);
  }
  return cleaned;
}

/**
 * Computes a deterministic SHA-256 hex digest of a normalized access code so raw codes are never stored in the DB.
 */
export function hashAccessCode(rawCode) {
  const norm = normalizeAccessCode(rawCode);
  if (!norm || norm.length < 6) return "";
  return crypto.createHash("sha256").update(`rmv_code_v1:${norm}`).digest("hex");
}

/**
 * Safe masked display prefix for creator management tables (e.g. `RMV-7K4P-••••`).
 */
export function formatCodePrefix(rawCode) {
  const norm = normalizeAccessCode(rawCode);
  if (norm.length < 4) return "RMV-••••";
  return `RMV-${norm.slice(0, 4)}-••••`;
}

export function normalizeVideoVisibility(raw, fallbackIsPublic = true) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "private") return "private";
  if (s === "public") return "public";
  return fallbackIsPublic ? "public" : "private";
}

export function privateUnlockCookieName(videoId) {
  const safeId = String(videoId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
  return `rmv_unlock_${safeId}`;
}

export function signPrivateVideoUnlockToken(videoId, codeId) {
  return signSessionToken(
    {
      type: "rmv_video_unlock",
      videoId: String(videoId || ""),
      codeId: String(codeId || ""),
    },
    UNLOCK_TTL_SECONDS,
  );
}

export function verifyPrivateVideoUnlockToken(token, expectedVideoId) {
  const parsed = verifySessionToken(token);
  if (!parsed || parsed.type !== "rmv_video_unlock") return null;
  if (!expectedVideoId || parsed.videoId !== expectedVideoId) return null;
  return parsed;
}
