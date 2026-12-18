import { PrivyClient } from "@privy-io/server-auth";

let cachedClient = null;
let cachedKey = "";

export function isPrivyConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID);
}

export function isPrivyServerVerificationConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID && process.env.PRIVY_APP_SECRET);
}

function getPrivyClient() {
  const appId = String(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();
  const appSecret = String(process.env.PRIVY_APP_SECRET || "").trim();
  if (!appId || !appSecret) return null;
  const key = `${appId}:${appSecret.slice(0, 8)}`;
  if (!cachedClient || cachedKey !== key) {
    cachedClient = new PrivyClient(appId, appSecret);
    cachedKey = key;
  }
  return cachedClient;
}

export async function verifyPrivyAccessToken(token) {
  if (!token || typeof token !== "string") return null;
  const client = getPrivyClient();
  if (!client) return null;
  try {
    const claims = await client.verifyAuthToken(token);
    return claims;
  } catch {
    return null;
  }
}

/** Extract canonical Privy user DID from verified claims (supports userId and sub). */
export function getClaimSubject(claims) {
  if (!claims || typeof claims !== "object") return "";
  return String(claims.userId || claims.sub || "").trim();
}

/** Fetch verified Privy user profile (email + primary wallet) server-side when possible. */
export async function fetchVerifiedPrivyUser(privyUserId) {
  if (!privyUserId) return null;
  const client = getPrivyClient();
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
