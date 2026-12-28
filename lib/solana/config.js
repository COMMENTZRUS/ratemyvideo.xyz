import { PublicKey } from "@solana/web3.js";

/** Redacts any `?api-key=...` / `&api-key=...` query secret from strings or Error messages. */
export function redactRpcApiKey(input) {
  const raw = input instanceof Error ? input.message : String(input ?? "");
  if (!raw) return "";
  return raw
    .replace(/([?&]api[-_]?key=)[^&\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/(%3f|%26)(api[-_]?key%3d)[^%&\s"'`<>)}\]]+/gi, "$1$2[REDACTED]");
}

/** True when a URL contains an embedded `api-key` query parameter. */
export function hasRpcApiKey(url) {
  return /([?&]api[-_]?key=|%3fapi[-_]?key%3d|%26api[-_]?key%3d)/i.test(String(url || ""));
}

/** True when the configured Solana RPC endpoint is hosted by Helius. */
export function isHeliusRpcUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  try {
    const host = new URL(raw).hostname.toLowerCase();
    return (
      host === "helius-rpc.com" ||
      host.endsWith(".helius-rpc.com") ||
      host === "helius.xyz" ||
      host.endsWith(".helius.xyz")
    );
  } catch {
    return false;
  }
}

/** Server-side Solana RPC URL (may contain a private API key — NEVER send to browsers). */
export function getSolanaRpcUrl() {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC_URL ||
    "https://api.devnet.solana.com"
  ).trim();
}

/**
 * Browser-safe Solana RPC URL fallback (never emits a URL containing `?api-key=`).
 * Browser code routes through `/api/solana/rpc` via `browserSolanaRpcUrl()`.
 */
export function getPublicSolanaRpcUrl() {
  const pub = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").trim();
  if (pub && !hasRpcApiKey(pub)) return pub;
  return getSolanaNetwork() === "mainnet-beta"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com";
}

/** Shared bearer secret for `POST /api/webhooks/helius` (fails closed when unset). */
export function getHeliusWebhookSecret() {
  return String(process.env.HELIUS_WEBHOOK_SECRET || "").trim();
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
