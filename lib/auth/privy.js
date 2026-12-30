import { PrivyClient } from "@privy-io/server-auth";

const clientCache = new Map();

function getCreatorCreds() {
  return {
    source: "creator",
    appId: String(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim(),
    appSecret: String(process.env.PRIVY_APP_SECRET || "").trim(),
  };
}

function getCommenterCreds() {
  return {
    source: "commenter",
    appId: String(process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID || "").trim(),
    appSecret: String(process.env.COMMENT_PROTOCOL_PRIVY_APP_SECRET || "").trim(),
  };
}

export function isPrivyConfigured() {
  return Boolean(getCreatorCreds().appId || getCommenterCreds().appId);
}

export function isCreatorPrivyConfigured() {
  return Boolean(getCreatorCreds().appId);
}

export function isCreatorPrivyServerVerificationConfigured() {
  const creator = getCreatorCreds();
  return Boolean(creator.appId && creator.appSecret);
}

export function isCommenterPrivyConfigured() {
  const creator = getCreatorCreds();
  const commenter = getCommenterCreds();
  return Boolean(commenter.appId && commenter.appId !== creator.appId);
}

export function isCommenterPrivyServerVerificationConfigured() {
  const commenter = getCommenterCreds();
  return Boolean(commenter.appId && commenter.appSecret);
}

export function isPrivyServerVerificationConfigured(preferredRole = "") {
  const creatorReady = isCreatorPrivyServerVerificationConfigured();
  const commenterReady = isCommenterPrivyServerVerificationConfigured();
  if (preferredRole === "commenter" && isCommenterPrivyConfigured()) {
    return commenterReady;
  }
  if (preferredRole === "creator" && isCreatorPrivyConfigured()) {
    return creatorReady;
  }
  return creatorReady || commenterReady;
}

function getOrCreateClient(creds) {
  if (!creds?.appId || !creds?.appSecret) return null;
  const key = `${creds.source}:${creds.appId}:${creds.appSecret.slice(0, 8)}`;
  if (!clientCache.has(key)) {
    clientCache.set(key, new PrivyClient(creds.appId, creds.appSecret));
  }
  return clientCache.get(key);
}

function getOrderedCreds(preferredRole = "") {
  const creator = getCreatorCreds();
  const commenter = getCommenterCreds();
  const distinct = Boolean(creator.appId && commenter.appId && creator.appId !== commenter.appId);
  const list = [];

  // When both Privy apps are distinct and a specific role is requested, strictly verify
  // against only that role's Privy app (never fall back across apps).
  if (distinct && preferredRole === "commenter") {
    if (commenter.appId && commenter.appSecret) list.push(commenter);
    return list;
  }
  if (distinct && preferredRole === "creator") {
    if (creator.appId && creator.appSecret) list.push(creator);
    return list;
  }

  if (preferredRole === "commenter") {
    if (commenter.appId && commenter.appSecret) list.push(commenter);
    if (creator.appId && creator.appSecret && creator.appId !== commenter.appId) list.push(creator);
  } else {
    if (creator.appId && creator.appSecret) list.push(creator);
    if (commenter.appId && commenter.appSecret && commenter.appId !== creator.appId) {
      list.push(commenter);
    }
  }
  return list;
}

/**
 * Verifies a Privy access token against the configured Creator and/or Comment Protocol Privy apps.
 * Returns `{ claims, source: "creator" | "commenter", appId }` on success, or `null`.
 */
export async function verifyPrivyAccessTokenWithSource(token, preferredRole = "") {
  if (!token || typeof token !== "string") return null;
  const ordered = getOrderedCreds(preferredRole);
  for (const creds of ordered) {
    const client = getOrCreateClient(creds);
    if (!client) continue;
    try {
      const claims = await client.verifyAuthToken(token);
      if (claims) {
        return { claims, source: creds.source, appId: creds.appId };
      }
    } catch {
      // Try next configured Privy app if present
    }
  }
  return null;
}

export async function verifyPrivyAccessToken(token, preferredRole = "") {
  const verified = await verifyPrivyAccessTokenWithSource(token, preferredRole);
  return verified?.claims || null;
}

/** Extract canonical Privy user DID from verified claims (supports userId and sub). */
export function getClaimSubject(claims) {
  if (!claims || typeof claims !== "object") return "";
  return String(claims.userId || claims.sub || "").trim();
}

/** Fetch verified Privy user profile (email + primary wallet) server-side from the matching Privy app. */
export async function fetchVerifiedPrivyUser(privyUserId, source = "creator") {
  if (!privyUserId) return null;
  const creds = source === "commenter" && isCommenterPrivyServerVerificationConfigured()
    ? getCommenterCreds()
    : getCreatorCreds();
  const client = getOrCreateClient(creds);
  if (!client) return null;
  try {
    const user = await client.getUser(privyUserId);
    const email = user?.email?.address || user?.google?.email || "";
    const linked = Array.isArray(user?.linkedAccounts) ? user.linkedAccounts : [];
    const solWallet = linked.find((a) => a.type === "wallet" && a.chainType === "solana")?.address;
    const anyWallet = user?.wallet?.address || linked.find((a) => a.type === "wallet")?.address || "";
    return {
      privyUserId: user?.id || privyUserId,
      email: String(email || ""),
      wallet: String(solWallet || anyWallet || ""),
    };
  } catch {
    return null;
  }
}
