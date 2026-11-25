#!/usr/bin/env node
/**
 * Sync Solana treasury env vars to Vercel production ONLY (never copy live private keys to development).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cwd = path.join(__dirname, "..");
const targetEnv = (process.env.VERCEL_TARGET_ENV || "production").trim();
if (!["production", "preview", "development"].includes(targetEnv)) {
  console.error("Invalid VERCEL_TARGET_ENV:", targetEnv);
  process.exit(1);
}

const treasury = (process.env.SOLANA_ESCROW_TREASURY || "").trim();
const secret = (process.env.SOLANA_TREASURY_SECRET_KEY || "").trim();
if (!treasury || !secret) {
  console.error("Set SOLANA_ESCROW_TREASURY and SOLANA_TREASURY_SECRET_KEY");
  process.exit(1);
}

const rpcUrl = (process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com").trim();
const publicRpcUrl = (process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com").trim();
const network = (process.env.NEXT_PUBLIC_SOLANA_NETWORK || "devnet").trim();

const VARS = {
  SOLANA_RPC_URL: rpcUrl,
  NEXT_PUBLIC_SOLANA_RPC_URL: publicRpcUrl,
  NEXT_PUBLIC_SOLANA_NETWORK: network,
  SOLANA_ESCROW_TREASURY: treasury,
  SOLANA_TREASURY_SECRET_KEY: secret,
  RMV_LAMPORTS_PER_CENT: (process.env.RMV_LAMPORTS_PER_CENT || "10000").trim(),
};

function addVar(name, value) {
  const r = spawnSync("vercel", ["env", "add", name, targetEnv, "--force", "--yes"], {
    cwd,
    input: `${value}\n`,
    encoding: "utf8",
    stdio: ["pipe", "inherit", "inherit"],
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`failed ${name} ${targetEnv}`);
    process.exit(r.status || 1);
  }
  console.log(`set ${name} (${targetEnv})`);
}

for (const [k, v] of Object.entries(VARS)) addVar(k, v);
console.log(`Solana env synced to ${targetEnv}. Treasury:`, treasury);
