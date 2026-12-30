import { Connection } from "@solana/web3.js";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  decodeUint256Hex,
  getEvmRpcUrl,
  isValidEvmAddress,
} from "../revenue/splitter.js";
import {
  getEscrowTreasuryAddress,
  getPublicSolanaRpcUrl,
  getSolanaNetwork,
  getSolanaRpcUrl,
  parsePublicKey,
  redactRpcApiKey,
} from "../solana/config.js";
import {
  ERC20_SELECTORS,
  ERC20_TRANSFER_TOPIC,
  SPL_ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  USDC_DECIMALS,
  browserSolanaRpcUrl,
  centsToMicroUsdc,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  encodeErc20BalanceOfCall,
  encodeErc20TransferCall,
  formatMicroUsdc,
  normalizeTxRef,
  waitForSolanaTxConfirmed,
} from "./escrowClient.js";

export {
  ERC20_SELECTORS,
  ERC20_TRANSFER_TOPIC,
  SPL_ASSOCIATED_TOKEN_PROGRAM_ID,
  SPL_TOKEN_PROGRAM_ID,
  USDC_DECIMALS,
  browserSolanaRpcUrl,
  centsToMicroUsdc,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  encodeErc20BalanceOfCall,
  encodeErc20TransferCall,
  formatMicroUsdc,
  normalizeTxRef,
  waitForSolanaTxConfirmed,
};

export const EVM_TESTNET_CHAIN_IDS = new Set([11155111, 84532]);

/**
 * True when running on Solana mainnet-beta OR in production without an explicit devnet/testnet override.
 * When active, devnet and Sepolia testnets (84532, 11155111) are rejected for funding and tips.
 */
export function isProductionMainnetMode() {
  if (getSolanaNetwork() === "mainnet-beta") return true;
  if (process.env.NODE_ENV === "production") {
    const allowTestnets = String(process.env.RMV_ALLOW_TESTNETS || "").trim().toLowerCase();
    if (allowTestnets === "true" || allowTestnets === "1") return false;
    const explicit = String(
      process.env.NEXT_PUBLIC_SOLANA_NETWORK || process.env.SOLANA_NETWORK || "",
    )
      .trim()
      .toLowerCase();
    if (!explicit || explicit === "mainnet" || explicit === "mainnet-beta") {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the canonical Circle SPL USDC mint for a Solana network, ignoring arbitrary client mints
 * and rejecting devnet when mainnet mode is active.
 */
export function resolveCanonicalSolanaUsdcMint(network = getSolanaNetwork()) {
  const raw = String(network || getSolanaNetwork()).trim().toLowerCase();
  const normalized = raw === "mainnet" || raw === "mainnet-beta" ? "mainnet-beta" : raw;
  if (normalized !== "mainnet-beta" && normalized !== "devnet") {
    return { ok: false, error: `Unsupported Solana network: ${network}` };
  }
  if (isProductionMainnetMode() && normalized !== "mainnet-beta") {
    return { ok: false, error: "Solana devnet is disabled when mainnet mode is active" };
  }
  const cfg = SOLANA_NETWORK_CONFIG[normalized];
  return {
    ok: true,
    network: normalized,
    usdcMint: cfg.usdcMint,
    config: cfg,
  };
}

/**
 * Resolves the canonical ERC-20 USDC configuration for an EVM chainId, ignoring arbitrary client
 * token addresses and rejecting Sepolia testnets (84532, 11155111) when mainnet mode is active.
 */
export function resolveCanonicalEvmUsdcConfig(chainId) {
  const cid = Number(chainId);
  const cfg = EVM_CHAIN_CONFIG[cid];
  if (!Number.isInteger(cid) || !cfg) {
    return { ok: false, error: `Unsupported EVM chainId: ${chainId}` };
  }
  if (isProductionMainnetMode() && EVM_TESTNET_CHAIN_IDS.has(cid)) {
    return {
      ok: false,
      error: `Testnet EVM chain (${cfg.name}) is disabled when mainnet mode is active`,
    };
  }
  return {
    ok: true,
    chainId: cid,
    name: cfg.name,
    rpcUrl: getEvmRpcUrl(cid) || cfg.rpcUrl,
    usdcAddress: cfg.usdcAddress,
    explorerBaseUrl: cfg.explorerBaseUrl,
    config: cfg,
  };
}

function padEvmAddress(addr) {
  return String(addr).trim().toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

/** Server-configured EVM treasury wallet for Ethereum / Base ERC20 USDC escrow. */
export function getEvmEscrowTreasuryAddress() {
  const raw = String(
    process.env.EVM_ESCROW_TREASURY || process.env.NEXT_PUBLIC_EVM_ESCROW_TREASURY || "",
  ).trim();
  return isValidEvmAddress(raw) ? raw : "";
}

export function getSolanaUsdcMint(network = getSolanaNetwork()) {
  const canonical = resolveCanonicalSolanaUsdcMint(network);
  if (canonical.ok) return canonical.usdcMint;
  const raw = String(network || getSolanaNetwork()).trim().toLowerCase();
  const normalized = raw === "mainnet" || raw === "mainnet-beta" ? "mainnet-beta" : "devnet";
  return SOLANA_NETWORK_CONFIG[normalized].usdcMint;
}

/** Pure parser for ERC20 Transfer logs matching token, sender, and recipient. */
export function parseErc20TransferLogs({ logs = [], tokenAddress, fromWallet, toTreasury }) {
  const targetToken = String(tokenAddress || "").trim().toLowerCase();
  const fromTopic = `0x${padEvmAddress(fromWallet)}`;
  const toTopic = `0x${padEvmAddress(toTreasury)}`;
  let total = 0n;

  for (const log of logs || []) {
    if (!log || typeof log !== "object") continue;
    if (String(log.address || "").toLowerCase() !== targetToken) continue;
    const topics = Array.isArray(log.topics) ? log.topics.map((t) => String(t).toLowerCase()) : [];
    if (topics.length < 3) continue;
    if (topics[0] !== ERC20_TRANSFER_TOPIC) continue;
    if (topics[1] !== fromTopic || topics[2] !== toTopic) continue;
    try {
      const value = decodeUint256Hex(log.data);
      if (value > 0n) total += value;
    } catch {
      continue;
    }
  }
  return total;
}

/** Pure parser for Solana preTokenBalances / postTokenBalances net delta for an owner & mint. */
export function computeSplTokenDelta({
  preTokenBalances = [],
  postTokenBalances = [],
  owner,
  mint,
}) {
  const sumFor = (list) =>
    (list || []).reduce((acc, entry) => {
      if (entry?.owner === owner && entry?.mint === mint) {
        return acc + BigInt(entry?.uiTokenAmount?.amount || "0");
      }
      return acc;
    }, 0n);

  return sumFor(postTokenBalances) - sumFor(preTokenBalances);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const evmRpcChainIdCache = new Map();
const EVM_CHAIN_ID_CACHE_TTL_MS = 10 * 60_000;

async function evmJsonRpcCall(rpcUrl, method, params = []) {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json?.error) {
    throw new Error(json.error.message || "RPC error");
  }
  return json?.result;
}

async function verifyEvmRpcChainId(rpcUrl, expectedChainId) {
  const now = Date.now();
  const cached = evmRpcChainIdCache.get(rpcUrl);
  if (cached && now - cached.checkedAt < EVM_CHAIN_ID_CACHE_TTL_MS) {
    return cached.chainId === expectedChainId;
  }
  try {
    const hexId = await evmJsonRpcCall(rpcUrl, "eth_chainId", []);
    const actualChainId = Number.parseInt(String(hexId || ""), 16);
    if (!Number.isInteger(actualChainId) || actualChainId <= 0) {
      return false;
    }
    evmRpcChainIdCache.set(rpcUrl, { chainId: actualChainId, checkedAt: now });
    return actualChainId === expectedChainId;
  } catch (e) {
    console.error(
      "[usdc/escrow] eth_chainId verification failed:",
      redactRpcApiKey(e?.message || String(e || "unknown error")),
    );
    return null;
  }
}

/** Verify an on-chain Ethereum / Base ERC20 USDC transfer receipt to the EVM escrow treasury. */
export async function verifyEvmUsdcFundingTx({
  txHash,
  fromWallet,
  toTreasury = getEvmEscrowTreasuryAddress(),
  minMicroUsdc,
  chainId = isProductionMainnetMode() ? 8453 : 84532,
}) {
  const cleanHash = normalizeTxRef(txHash, "evm");
  if (!/^0x[0-9a-f]{64}$/.test(cleanHash)) {
    return { ok: false, error: "Invalid EVM transaction hash" };
  }
  if (!isValidEvmAddress(fromWallet)) {
    return { ok: false, error: "Invalid EVM sender wallet address" };
  }
  const cleanFromWallet = String(fromWallet).trim().toLowerCase();
  if (!isValidEvmAddress(toTreasury)) {
    return { ok: false, error: "EVM_ESCROW_TREASURY is not configured on this server" };
  }
  const cleanTreasury = String(toTreasury).trim().toLowerCase();

  const canonical = resolveCanonicalEvmUsdcConfig(chainId);
  if (!canonical.ok) {
    return { ok: false, error: canonical.error };
  }
  const resolvedToken = canonical.usdcAddress;
  const required = typeof minMicroUsdc === "bigint" ? minMicroUsdc : BigInt(minMicroUsdc || 0);
  if (required <= 0n) {
    return { ok: false, error: "Invalid minimum USDC amount" };
  }

  const chainCheck = await verifyEvmRpcChainId(canonical.rpcUrl, canonical.chainId);
  if (chainCheck === false) {
    console.error(
      `[usdc/escrow] EVM RPC chainId mismatch for expected chain ${canonical.chainId} (${redactRpcApiKey(canonical.rpcUrl)})`,
    );
    return {
      ok: false,
      transientError: true,
      error: "EVM verification node configuration mismatch — please contact support",
    };
  }
  if (chainCheck === null) {
    return {
      ok: false,
      transientError: true,
      error: "EVM verification RPC is temporarily unavailable — please retry shortly",
    };
  }

  const requiredConfirmations = canonical.chainId === 1 ? 3 : 2;
  let receipt = null;
  let confirmedDepth = 0;
  let lastErr = "";

  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      if (!receipt) {
        const res = await evmJsonRpcCall(canonical.rpcUrl, "eth_getTransactionReceipt", [cleanHash]);
        if (res) receipt = res;
      }
      if (receipt) {
        if (String(receipt.status || "").toLowerCase() !== "0x1") {
          return { ok: false, error: "EVM transaction reverted on-chain" };
        }
        const receiptBlock = Number.parseInt(String(receipt.blockNumber || ""), 16);
        const latestBlockHex = await evmJsonRpcCall(canonical.rpcUrl, "eth_blockNumber", []);
        const latestBlock = Number.parseInt(String(latestBlockHex || ""), 16);
        if (Number.isInteger(receiptBlock) && Number.isInteger(latestBlock) && latestBlock >= receiptBlock) {
          confirmedDepth = latestBlock - receiptBlock + 1;
          if (confirmedDepth >= requiredConfirmations) break;
        }
      }
    } catch (e) {
      lastErr = redactRpcApiKey(e?.message || "RPC request failed");
    }
    if (attempt < 5) await sleep(1500 + attempt * 800);
  }

  if (!receipt) {
    if (lastErr) {
      console.error("[usdc/escrow] verifyEvmUsdcFundingTx RPC error:", lastErr);
    }
    return {
      ok: false,
      transientError: true,
      error: "EVM transaction receipt not found yet — wait a few seconds and retry",
    };
  }
  if (confirmedDepth < requiredConfirmations) {
    if (lastErr) {
      console.error("[usdc/escrow] verifyEvmUsdcFundingTx confirmation check error:", lastErr);
    }
    return {
      ok: false,
      transientError: true,
      error: `Waiting for on-chain confirmations (${confirmedDepth}/${requiredConfirmations} blocks) — please retry in a few seconds`,
    };
  }
  if (String(receipt.from || "").toLowerCase() !== cleanFromWallet) {
    return { ok: false, error: "Transaction sender does not match funding wallet" };
  }

  const transferred = parseErc20TransferLogs({
    logs: receipt.logs,
    tokenAddress: resolvedToken,
    fromWallet: cleanFromWallet,
    toTreasury: cleanTreasury,
  });

  if (transferred < required) {
    return {
      ok: false,
      error: `Insufficient USDC transferred (${formatMicroUsdc(transferred)} < ${formatMicroUsdc(required)})`,
    };
  }

  return {
    ok: true,
    microUsdc: transferred.toString(),
    txHash: cleanHash,
    fromWallet: cleanFromWallet,
    chainId: canonical.chainId,
    tokenAddress: resolvedToken,
    confirmations: confirmedDepth,
  };
}

/** Verify an on-chain Solana SPL USDC transfer to the Solana escrow treasury. */
export async function verifySolanaUsdcFundingTx({
  signature,
  fromWallet,
  toTreasury = getEscrowTreasuryAddress(),
  minMicroUsdc,
  network = getSolanaNetwork(),
}) {
  const cleanSig = normalizeTxRef(signature, "solana");
  if (!cleanSig || !fromWallet) {
    return { ok: false, error: "signature and fromWallet required" };
  }
  const fromPk = parsePublicKey(fromWallet);
  const treasuryPk = parsePublicKey(toTreasury);
  if (!fromPk || !treasuryPk) {
    return { ok: false, error: "Invalid Solana wallet or treasury address" };
  }
  const canonical = resolveCanonicalSolanaUsdcMint(network);
  if (!canonical.ok) {
    return { ok: false, error: canonical.error };
  }
  const mint = canonical.usdcMint;
  const required = typeof minMicroUsdc === "bigint" ? minMicroUsdc : BigInt(minMicroUsdc || 0);
  if (required <= 0n) {
    return { ok: false, error: "Invalid minimum USDC amount" };
  }

  const rpcUrl = getSolanaRpcUrl(canonical.network);
  const conn = new Connection(rpcUrl, "confirmed");
  let tx = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      tx = await conn.getParsedTransaction(cleanSig, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (tx) break;
    } catch (e) {
      lastErr = e;
    }
    if (attempt < 5) await sleep(1500 + attempt * 500);
  }

  if (!tx?.meta) {
    const safeErr = lastErr ? redactRpcApiKey(lastErr.message || String(lastErr)) : "";
    if (safeErr) {
      console.error("[usdc/escrow] verifySolanaUsdcFundingTx RPC error:", safeErr);
    }
    return {
      ok: false,
      transientError: true,
      error: "Solana SPL USDC transaction not confirmed yet — please wait a few seconds and retry",
    };
  }
  if (tx.meta.err) {
    return {
      ok: false,
      transientError: false,
      error: "Solana SPL USDC transaction failed on-chain",
    };
  }

  const fromStr = fromPk.toBase58();
  const treasuryStr = treasuryPk.toBase58();
  const staticKeys = tx.transaction.message.accountKeys || [];
  const signedBySender = staticKeys.some((k) => {
    const keyStr = typeof k === "string" ? k : k?.pubkey?.toBase58?.() || String(k?.pubkey || "");
    return keyStr === fromStr && Boolean(k?.signer);
  });
  if (!signedBySender) {
    return { ok: false, error: "Funding wallet did not sign this Solana transaction" };
  }

  const treasuryDelta = computeSplTokenDelta({
    preTokenBalances: tx.meta.preTokenBalances,
    postTokenBalances: tx.meta.postTokenBalances,
    owner: treasuryStr,
    mint,
  });
  const senderDelta = computeSplTokenDelta({
    preTokenBalances: tx.meta.preTokenBalances,
    postTokenBalances: tx.meta.postTokenBalances,
    owner: fromStr,
    mint,
  });

  if (treasuryDelta < required) {
    return {
      ok: false,
      error: `Insufficient SPL USDC received (${formatMicroUsdc(treasuryDelta > 0n ? treasuryDelta : 0n)} < ${formatMicroUsdc(required)})`,
    };
  }
  if (-senderDelta < required) {
    return {
      ok: false,
      error: "Funding wallet SPL USDC balance did not decrease by required bounty amount",
    };
  }

  return {
    ok: true,
    microUsdc: treasuryDelta.toString(),
    signature: cleanSig,
    fromWallet: fromStr,
    mintAddress: mint,
    network: canonical.network,
  };
}

/** Builds browser-safe dual-chain USDC escrow info for client funding widgets. */
export function buildDualChainUsdcEscrowInfo({
  amountCents,
  network = getSolanaNetwork(),
  chainId = isProductionMainnetMode() ? 8453 : 84532,
}) {
  const mainnetOnly = isProductionMainnetMode();
  const solNet = mainnetOnly
    ? "mainnet-beta"
    : network === "mainnet-beta"
      ? "mainnet-beta"
      : "devnet";
  const solTreasury = getEscrowTreasuryAddress();
  const solMint = SOLANA_NETWORK_CONFIG[solNet].usdcMint;
  const solRpc =
    solNet === getSolanaNetwork()
      ? getPublicSolanaRpcUrl()
      : SOLANA_NETWORK_CONFIG[solNet].rpcUrl;

  const requestedCid = Number(chainId);
  const evmCid =
    EVM_CHAIN_CONFIG[requestedCid] && !(mainnetOnly && EVM_TESTNET_CHAIN_IDS.has(requestedCid))
      ? requestedCid
      : mainnetOnly
        ? 8453
        : 84532;
  const evmCfg = EVM_CHAIN_CONFIG[evmCid];
  const evmTreasury = getEvmEscrowTreasuryAddress();
  const evmToken = evmCfg.usdcAddress;
  const exposedChains = mainnetOnly
    ? { 1: EVM_CHAIN_CONFIG[1], 8453: EVM_CHAIN_CONFIG[8453] }
    : EVM_CHAIN_CONFIG;

  return {
    microUsdc: centsToMicroUsdc(amountCents).toString(),
    solanaUsdc: {
      configured: Boolean(solTreasury),
      treasuryAddress: solTreasury,
      network: solNet,
      rpcUrl: solRpc,
      usdcMint: solMint,
      explorerBaseUrl: SOLANA_NETWORK_CONFIG[solNet].explorerBaseUrl,
    },
    evmUsdc: {
      configured: Boolean(evmTreasury),
      treasuryAddress: evmTreasury,
      chainId: evmCid,
      chainName: evmCfg.name,
      rpcUrl: evmCfg.rpcUrl,
      usdcAddress: evmToken,
      explorerBaseUrl: evmCfg.explorerBaseUrl,
      chains: exposedChains,
    },
  };
}
