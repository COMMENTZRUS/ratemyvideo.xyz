import { PublicKey } from "@solana/web3.js";

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOLANA_SYSTEM_PROGRAM = "11111111111111111111111111111111";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const PANORAMA_PROGRAM_IDS = {
  "mainnet-beta": {
    market: "ANaRsxFPsw6CSfsHw9iAb9qa85fCswDwy2gntK5qEpzA",
    splitter: "BraVN2Vj4poPhZubdhdfdh9WykVZKuwXz4pHFboAjkXZ",
  },
  devnet: {
    market: "6NSU4y7nZggS6xSj9k6ChFgyU2DyTBZpVCq74wjg2hKY",
    splitter: "E9q52F6RRPGMb4yatWW1AzyNEiMuB9FhMpDcWvwrQuJf",
  },
};

export const EXECUTABLE_SOLANA_PROGRAM_IDS = new Set([
  SOLANA_SYSTEM_PROGRAM,
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "ComputeBudget111111111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
  "SysvarC1ock11111111111111111111111111111111",
  "BPFLoader2111111111111111111111111111111111",
  "BPFLoaderUpgradeab1e11111111111111111111111",
  "Vote111111111111111111111111111111111111111",
  "Stake11111111111111111111111111111111111111",
  "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr",
  "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo",
  "AddressLookupTab1e1111111111111111111111111",
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  PANORAMA_PROGRAM_IDS["mainnet-beta"].market,
  PANORAMA_PROGRAM_IDS["mainnet-beta"].splitter,
  PANORAMA_PROGRAM_IDS.devnet.market,
  PANORAMA_PROGRAM_IDS.devnet.splitter,
]);

export const SPLITTER_SELECTORS = {
  availableAllotment: "0xaf8380b0", // availableAllotment(address,address)
  withdrawAll: "0x09cae2c8", // withdrawAll(address,address)
  totalShares: "0x3a98ef39", // totalShares()
  shares: "0xce7c2ac2", // shares(address)
  nonces: "0x7ecebe00", // nonces(address)
  owner: "0x8da5cb5b", // owner()
};

export const EVM_CHAIN_CONFIG = {
  1: {
    chainId: 1,
    name: "Ethereum Mainnet",
    rpcUrl: "https://eth.llamarpc.com",
    usdcAddress: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
    explorerBaseUrl: "https://etherscan.io",
  },
  11155111: {
    chainId: 11155111,
    name: "Ethereum Sepolia",
    rpcUrl: "https://rpc.sepolia.org",
    usdcAddress: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    explorerBaseUrl: "https://sepolia.etherscan.io",
  },
  8453: {
    chainId: 8453,
    name: "Base Mainnet",
    rpcUrl: "https://mainnet.base.org",
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    explorerBaseUrl: "https://basescan.org",
  },
  84532: {
    chainId: 84532,
    name: "Base Sepolia",
    rpcUrl: "https://sepolia.base.org",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    explorerBaseUrl: "https://sepolia.basescan.org",
  },
};

export const SOLANA_NETWORK_CONFIG = {
  "mainnet-beta": {
    name: "Solana Mainnet-Beta",
    cluster: "mainnet-beta",
    rpcUrl: "https://api.mainnet-beta.solana.com",
    usdcMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    explorerBaseUrl: "https://solscan.io",
  },
  devnet: {
    name: "Solana Devnet",
    cluster: "devnet",
    rpcUrl: "https://api.devnet.solana.com",
    usdcMint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
    explorerBaseUrl: "https://solscan.io",
  },
};

export const DEFAULT_CHAIN_CONFIG = EVM_CHAIN_CONFIG;

/**
 * Resolves the server-side EVM JSON-RPC URL for a supported chainId, preferring private
 * env overrides (`EVM_RPC_URL_MAINNET`, `EVM_RPC_URL_BASE`, `EVM_RPC_URL_SEPOLIA`,
 * `EVM_RPC_URL_BASE_SEPOLIA`) over public fallback RPCs.
 */
export function getEvmRpcUrl(chainId) {
  const cid = Number(chainId);
  const envMap = {
    1: process.env.EVM_RPC_URL_MAINNET,
    8453: process.env.EVM_RPC_URL_BASE,
    11155111: process.env.EVM_RPC_URL_SEPOLIA,
    84532: process.env.EVM_RPC_URL_BASE_SEPOLIA,
  };
  const override = String(envMap[cid] || "").trim();
  if (override && /^https?:\/\//i.test(override)) {
    return override;
  }
  return EVM_CHAIN_CONFIG[cid]?.rpcUrl || "";
}

export function isValidEvmAddress(addr) {
  const s = String(addr || "").trim();
  return EVM_ADDRESS_RE.test(s) && s.toLowerCase() !== ZERO_ADDRESS;
}

export function isValidSolanaAddress(addr) {
  const s = String(addr || "").trim();
  return SOLANA_ADDRESS_RE.test(s) && s !== SOLANA_SYSTEM_PROGRAM;
}

/**
 * Rejects executable Solana program IDs, PDAs / off-curve addresses, and invalid public keys
 * so payouts cannot be burned to non-claimable program or PDA accounts.
 */
export function isClaimableSolanaWallet(addr) {
  const s = String(addr || "").trim();
  if (!isValidSolanaAddress(s) || EXECUTABLE_SOLANA_PROGRAM_IDS.has(s)) {
    return false;
  }
  try {
    const pk = new PublicKey(s);
    if (pk.toBase58() !== s) return false;
    return PublicKey.isOnCurve(pk.toBytes());
  } catch {
    return false;
  }
}

export function isValidAddressForFamily(chainFamily, addr) {
  if (chainFamily === "solana") return isClaimableSolanaWallet(addr);
  return isValidEvmAddress(addr);
}

function padAddress(addr) {
  return String(addr).trim().toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

export function encodeAvailableAllotmentCall(shareholder, tokenAddress) {
  if (!isValidEvmAddress(shareholder)) throw new Error("Invalid shareholder address");
  const token = tokenAddress ? padAddress(tokenAddress) : "0".repeat(64);
  return `${SPLITTER_SELECTORS.availableAllotment}${padAddress(shareholder)}${token}`;
}

export function encodeWithdrawAllCall(shareholder, tokenAddress) {
  if (!isValidEvmAddress(shareholder)) throw new Error("Invalid shareholder address");
  const token = tokenAddress ? padAddress(tokenAddress) : "0".repeat(64);
  return `${SPLITTER_SELECTORS.withdrawAll}${padAddress(shareholder)}${token}`;
}

export function encodeNoncesCall(ownerAddress) {
  if (!isValidEvmAddress(ownerAddress)) throw new Error("Invalid owner address");
  return `${SPLITTER_SELECTORS.nonces}${padAddress(ownerAddress)}`;
}

export function decodeUint256Hex(hex) {
  if (!hex || hex === "0x") return 0n;
  const s = String(hex).trim();
  if (!/^0x[0-9a-fA-F]+$/.test(s)) return 0n;
  return BigInt(s);
}

/**
 * Builds canonical EIP-712 typed data for FTDP ERC20 MultiSplitter `setSharesMultiMeta`.
 * Matches exact contract typehash order: (updates, nonce, deadline).
 * Decoupled from L2 Streamy naming; slated for replacement by `@ftdp/sdk`.
 */
export function buildSetSharesTypedData({
  chainId,
  splitterAddress,
  updates,
  nonce,
  deadline,
  domainName = "FTDPAdminSplitter",
}) {
  if (!isValidEvmAddress(splitterAddress)) {
    throw new Error("Invalid splitter address");
  }
  const normalizedUpdates = updates.map((u) => {
    if (!isValidEvmAddress(u.shareholder)) {
      throw new Error(`Invalid collaborator address: ${u.shareholder}`);
    }
    const shares = BigInt(u.shares);
    if (shares < 0n) throw new Error("Share count must be non-negative");
    return {
      shareholder: String(u.shareholder).trim(),
      shares: shares.toString(),
    };
  });

  return {
    domain: {
      name: String(domainName || "FTDPAdminSplitter").trim(),
      version: "1",
      chainId: Number(chainId),
      verifyingContract: String(splitterAddress).trim(),
    },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      HolderAndShares: [
        { name: "shareholder", type: "address" },
        { name: "shares", type: "uint256" },
      ],
      SetSharesMulti: [
        { name: "updates", type: "HolderAndShares[]" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "SetSharesMulti",
    message: {
      updates: normalizedUpdates,
      nonce: BigInt(nonce).toString(),
      deadline: BigInt(deadline).toString(),
    },
  };
}
