import { PublicKey } from "@solana/web3.js";

/**
 * Redacts embedded RPC API keys and query secrets (Helius, Alchemy `/v2/<key>`,
 * Infura `/v3/<key>`, QuickNode `quiknode.pro/<key>`, `apikey=`, `token=`, etc.)
 * from URLs, strings, or Error messages.
 */
export function redactRpcApiKey(input) {
  const raw = input instanceof Error ? input.message : String(input ?? "");
  if (!raw) return "";
  return raw
    .replace(
      /([?&](?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|token|secret|auth|key)=)[^&\s"'`<>)}\]]+/gi,
      "$1[REDACTED]",
    )
    .replace(
      /(%3f|%26)((?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|token|secret|auth|key)%3d)[^%&\s"'`<>)}\]]+/gi,
      "$1$2[REDACTED]",
    )
    .replace(/((?:alchemy\.com|alchemyapi\.io)\/v2\/)[^/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/(infura\.io\/v3\/)[^/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/((?:quiknode\.pro|quicknode\.com)\/)[^/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/((?:alchemy\.com|alchemyapi\.io)%2fv2%2f)[^%/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/(infura\.io%2fv3%2f)[^%/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]")
    .replace(/((?:quiknode\.pro|quicknode\.com)%2f)[^%/?&#\s"'`<>)}\]]+/gi, "$1[REDACTED]");
}

/** True when a URL contains an embedded RPC API key or query/path secret. */
export function hasRpcApiKey(url) {
  const s = String(url || "");
  return (
    /([?&](?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|token|secret|auth|key)=|%3f(?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|token|secret|auth|key)%3d|%26(?:api[-_]?key|apikey|access[-_]?token|auth[-_]?token|token|secret|auth|key)%3d)/i.test(
      s,
    ) ||
    /(?:alchemy\.com|alchemyapi\.io)\/v2\/[^/?&#\s]+/i.test(s) ||
    /infura\.io\/v3\/[^/?&#\s]+/i.test(s) ||
    /(?:quiknode\.pro|quicknode\.com)\/[^/?&#\s]+/i.test(s)
  );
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

function isProdTestnetAllowed() {
  const raw = String(process.env.RMV_ALLOW_TESTNETS || "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

/**
 * Server-side Solana RPC URL (may contain a private API key — NEVER send to browsers).
 * Optionally accepts a target `network` (`mainnet-beta`, `devnet`, `testnet`) so callers
 * verifying a bounty pinned to a specific cluster hit the matching RPC endpoint.
 */
export function getSolanaRpcUrl(network = "") {
  const requested = String(network || "").trim().toLowerCase();
  const normalizedReq =
    requested === "mainnet" || requested === "mainnet-beta"
      ? "mainnet-beta"
      : requested === "devnet" || requested === "testnet"
        ? requested
        : "";
  const configured = String(
    process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "",
  ).trim();
  const activeNet = getSolanaNetwork();

  if (normalizedReq) {
    if (normalizedReq === activeNet && configured) {
      return configured;
    }
    if (normalizedReq === "mainnet-beta") return "https://api.mainnet-beta.solana.com";
    if (normalizedReq === "testnet") return "https://api.testnet.solana.com";
    return "https://api.devnet.solana.com";
  }

  if (configured) return configured;
  return activeNet === "mainnet-beta"
    ? "https://api.mainnet-beta.solana.com"
    : activeNet === "testnet"
      ? "https://api.testnet.solana.com"
      : "https://api.devnet.solana.com";
}

/**
 * Browser-safe Solana RPC URL fallback (never emits a URL containing `?api-key=` or provider path keys).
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

/**
 * Explicit cluster network name (`devnet`, `testnet`, or `mainnet-beta`).
 * Aligned with `isProductionMainnetMode()`: when `NODE_ENV === "production"` without
 * `RMV_ALLOW_TESTNETS=1`, defaults to `"mainnet-beta"` instead of `"devnet"`.
 */
export function getSolanaNetwork() {
  const explicit = String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || process.env.SOLANA_NETWORK || "")
    .trim()
    .toLowerCase();
  if (explicit === "mainnet" || explicit === "mainnet-beta") return "mainnet-beta";
  if (explicit === "testnet") return "testnet";
  if (explicit === "devnet") return "devnet";
  const configuredRpc = String(
    process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "",
  )
    .trim()
    .toLowerCase();
  if (configuredRpc.includes("mainnet")) return "mainnet-beta";
  if (configuredRpc.includes("testnet")) return "testnet";
  if (configuredRpc.includes("devnet")) return "devnet";
  if (process.env.NODE_ENV === "production" && !isProdTestnetAllowed()) {
    return "mainnet-beta";
  }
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
