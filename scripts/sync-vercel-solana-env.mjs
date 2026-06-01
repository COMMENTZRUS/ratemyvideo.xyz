#!/usr/bin/env node
/**
 * Sync Solana treasury env vars to Vercel production (+ development).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cwd = path.join(__dirname, "..");
const ENVS = ["production", "development"];

const treasury = (process.env.SOLANA_ESCROW_TREASURY || "").trim();
const secret = (process.env.SOLANA_TREASURY_SECRET_KEY || "").trim();
if (!treasury || !secret) {
  console.error("Set SOLANA_ESCROW_TREASURY and SOLANA_TREASURY_SECRET_KEY");
  process.exit(1);
}

const VARS = {
  SOLANA_RPC_URL: "https://api.devnet.solana.com",
  NEXT_PUBLIC_SOLANA_RPC_URL: "https://api.devnet.solana.com",
  SOLANA_ESCROW_TREASURY: treasury,
  SOLANA_TREASURY_SECRET_KEY: secret,
  RMV_LAMPORTS_PER_CENT: "10000",
};

function addVar(name, value) {
  for (const env of ENVS) {
    const r = spawnSync("vercel", ["env", "add", name, env, "--force", "--yes"], {
      cwd,
      input: `${value}\n`,
      encoding: "utf8",
      stdio: ["pipe", "inherit", "inherit"],
      shell: process.platform === "win32",
    });
    if (r.status !== 0) {
      console.error(`failed ${name} ${env}`);
      process.exit(r.status || 1);
    }
    console.log(`set ${name} (${env})`);
  }
}

for (const [k, v] of Object.entries(VARS)) addVar(k, v);
console.log("Solana env synced. Treasury:", treasury);
