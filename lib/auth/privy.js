import { PrivyClient } from "@privy-io/server-auth";

export function isPrivyConfigured() {
  return Boolean(process.env.NEXT_PUBLIC_PRIVY_APP_ID);
}

function getPrivyClient() {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;
  const appSecret = process.env.PRIVY_APP_SECRET;
  if (!appId || !appSecret) return null;
  return new PrivyClient(appId, appSecret);
}

export async function verifyPrivyAccessToken(token) {
  if (!token) return null;
  const client = getPrivyClient();
  if (!client) return null;
  try {
    const claims = await client.verifyAuthToken(token);
    return claims;
  } catch {
    return null;
  }
}
