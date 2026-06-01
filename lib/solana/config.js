import { PublicKey } from "@solana/web3.js";

export function getSolanaRpcUrl() {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  ).trim();
}

export function getEscrowTreasuryAddress() {
  return String(process.env.SOLANA_ESCROW_TREASURY || "").trim();
}

export function getTreasuryKeypairSecret() {
  return String(process.env.SOLANA_TREASURY_SECRET_KEY || "").trim();
}

/** Demo mapping: 1 USD cent → lamports (default ~0.00001 SOL on devnet). */
export function centsToLamports(cents) {
  const mult = Number(process.env.RMV_LAMPORTS_PER_CENT || 10_000);
  return Math.max(1, Math.floor(Number(cents || 0) * mult));
}

export function lamportsToSol(lamports) {
  return Number(lamports) / 1_000_000_000;
}

export function parsePublicKey(addr) {
  try {
    return new PublicKey(String(addr || "").trim());
  } catch {
    return null;
  }
}

export function solanaConfigured() {
  return Boolean(getEscrowTreasuryAddress() && getSolanaRpcUrl());
}

export function solanaPayoutsConfigured() {
  return Boolean(solanaConfigured() && getTreasuryKeypairSecret());
}
