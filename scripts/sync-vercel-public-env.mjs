#!/usr/bin/env node
/**
 * Sync public ecosystem env vars to Vercel (ratemyvideo-xyz project).
 * Secrets (PANORAMA_API_KEY, PRIVY_APP_SECRET, etc.) must be set manually in the dashboard.
 *
 * Usage: node scripts/sync-vercel-public-env.mjs
 */
import { spawnSync } from "node:child_process";

const PROJECT = process.env.VERCEL_PROJECT || "ratemyvideo-xyz";
const ENVS = ["production", "preview", "development"];

const VARS = {
  NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL: "https://commentprotocol.com",
  NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID: "ratemyvideo",
  NEXT_PUBLIC_RMV_PUBLIC_ORIGIN: "https://ratemyvideo.xyz",
  NEXT_PUBLIC_PANORAMA_MARKET_API: "https://panorama-market-api.vercel.app",
  NEXT_PUBLIC_PANORAMA_ASSET_ORIGIN: "https://panoramaprotocol.com",
  NEXT_PUBLIC_PANORAMA_PUBLISHER_ID: "pub_ratemyvideo",
  NEXT_PUBLIC_PANORAMA_PLACEMENT_ID: "demo-video-preroll-rmv",
  PANORAMA_API_BASE_URL: "https://panorama-market-api.vercel.app",
  PANORAMA_CREATOR_ID: "pub_ratemyvideo",
  PANORAMA_PLACEMENT_ID: "demo-video-preroll-rmv",
  COMMENT_PROTOCOL_API_URL: "https://commentprotocol.com",
  NEXT_PUBLIC_SOLANA_RPC_URL: "https://api.devnet.solana.com",
  SOLANA_RPC_URL: "https://api.devnet.solana.com",
  RMV_LAMPORTS_PER_CENT: "10000",
};

function run(cmd, args, input) {
  const r = spawnSync(cmd, args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    shell: process.platform === "win32",
  });
  return r;
}

for (const [key, value] of Object.entries(VARS)) {
  for (const env of ENVS) {
    const args = ["env", "add", key, env, "--force", "--yes"];
    const r = run("vercel", args, value);
    if (r.status === 0) {
      console.log(`✓ ${key} (${env})`);
    } else {
      const err = (r.stderr || r.stdout || "").trim();
      console.warn(`⚠ ${key} (${env}): ${err || "failed"}`);
    }
  }
}

console.log("\nDone. Set PANORAMA_API_KEY manually for server-side video registration.");
