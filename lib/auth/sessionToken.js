import crypto from "node:crypto";

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
export const SESSION_TOKEN_TYPE = "rmv_session";
const DEV_FALLBACK_SECRET = "dev_rmv_session_change_me_local_only_32b";

function getSessionSecret() {
  const envSecret = String(process.env.SESSION_SECRET || "").trim();
  if (envSecret.length >= 32) return envSecret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to at least 32 characters in production.");
  }
  return envSecret || DEV_FALLBACK_SECRET;
}

export function signSessionToken(payload, ttlSeconds = SESSION_TTL_SECONDS) {
  const secret = getSessionSecret();
  const nowSec = Math.floor(Date.now() / 1000);
  const body = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const raw = Buffer.from(JSON.stringify(body)).toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(raw).digest("base64url");
  return `${raw}.${sig}`;
}

export function verifySessionToken(token, { expectedType, allowUntyped = false } = {}) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [raw, sig] = parts;
  if (!raw || !sig) return null;

  let secret;
  try {
    secret = getSessionSecret();
  } catch {
    return null;
  }

  const expected = crypto.createHmac("sha256", secret).update(raw).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const expSec = Number(parsed.exp);
    if (!Number.isFinite(expSec) || expSec <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    if (expectedType) {
      if (parsed.type === undefined) {
        if (!allowUntyped) return null;
      } else if (parsed.type !== expectedType) {
        return null;
      }
    }
    return parsed;
  } catch {
    return null;
  }
}
