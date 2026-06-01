#!/usr/bin/env node
/**
 * Obtain a Panorama Market API JWT (operator scope) for server-side creator-video writes.
 * Usage: node scripts/obtain-panorama-token.mjs [baseUrl]
 */
const base = (process.argv[2] || process.env.PANORAMA_API_BASE_URL || "https://panorama-market-api.vercel.app").replace(
  /\/$/,
  "",
);
const accountAddress = "0x0000000000000000000000000000000000000001";

async function post(path, body) {
  const res = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${path} ${res.status}: ${JSON.stringify(json)}`);
  }
  return json;
}

const nonceRes = await post("/market_public/accounts/nonce", {
  data: { attributes: { account_address: accountAddress } },
});
const nonce = nonceRes?.data?.attributes?.nonce;
if (!nonce) throw new Error("No nonce returned");

const message = `Sign in to Panorama Market\nAccount: ${accountAddress}\nNonce: ${nonce}`;
const verifyRes = await post("/market_public/accounts/verify", {
  data: {
    attributes: {
      account_address: accountAddress,
      message,
      signature: "0xmock",
      requested_role: "operator",
    },
  },
});

const token = verifyRes?.data?.attributes?.access_token;
if (!token) throw new Error("No access_token returned");
process.stdout.write(token);
