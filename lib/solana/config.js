import { PublicKey } from "@solana/web3.js";

/** Server-side Solana RPC URL (may contain a private API key — NEVER send to browsers). */
export function getSolanaRpcUrl() {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  ).trim();
}

/** Browser-safe Solana RPC URL (uses NEXT_PUBLIC_SOLANA_RPC_URL or public cluster RPC). */
export function getPublicSolanaRpcUrl() {
  const pub = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").trim();
  if (pub) return pub;
  return getSolanaNetwork() === "mainnet-beta"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com";
}

/** Explicit cluster network name (`devnet`, `testnet`, or `mainnet-beta`). */
export function getSolanaNetwork() {
  const explicit = String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || process.env.SOLANA_NETWORK || "")
    .trim()
    .toLowerCase();
  if (explicit === "mainnet" || explicit === "mainnet-beta") return "mainnet-beta";
  if (explicit === "testnet") return "testnet";
  if (explicit === "devnet") return "devnet";
  const rpc = getSolanaRpcUrl().toLowerCase();
  if (rpc.includes("mainnet")) return "mainnet-beta";
  if (rpc.includes("testnet")) return "testnet";
  return "devnet";
}

export function getEscrowTreasuryAddress() {
  return String(process.env.SOLANA_ESCROW_TREASURY || "").trim();
}

export function getTreasuryKeypairSecret() {
  return String(process.env.SOLANA_TREASURY_SECRET_KEY || "").trim();
}

/** Demo mapping: 1 USD cent -> lamports (default ~0.00001 SOL on devnet). */
export function centsToLamports(cents) {
  const parsedMult = Number(process.env.RMV_LAMPORTS_PER_CENT);
  const mult = Number.isFinite(parsedMult) && parsedMult > 0 ? parsedMult : 10_000;
  const amountCents = Number(cents);
  if (!Number.isFinite(amountCents) || amountCents <= 0) return 0;
  return Math.max(1, Math.floor(amountCents * mult));
}

export function lamportsToSol(lamports) {
  return Number(lamports || 0) / 1_000_000_000;
}

export function parsePublicKey(addr) {
  try {
    return new PublicKey(String(addr || "").trim());
  } catch {
    return null;
  }
}

export function solanaConfigured() {
  return Boolean(parsePublicKey(getEscrowTreasuryAddress()) && getSolanaRpcUrl());
}

export function solanaPayoutsConfigured() {
  return Boolean(solanaConfigured() && getTreasuryKeypairSecret());
}
