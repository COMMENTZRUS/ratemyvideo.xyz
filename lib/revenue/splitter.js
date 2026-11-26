const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const SPLITTER_SELECTORS = {
  availableAllotment: "0xaf8380b0", // availableAllotment(address,address)
  withdrawAll: "0x09cae2c8", // withdrawAll(address,address)
  totalShares: "0x3a98ef39", // totalShares()
  shares: "0xce7c2ac2", // shares(address)
  nonces: "0x7ecebe00", // nonces(address)
  owner: "0x8da5cb5b", // owner()
};

export const DEFAULT_CHAIN_CONFIG = {
  84532: {
    name: "Base Sepolia",
    rpcUrl: "https://sepolia.base.org",
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    explorerBaseUrl: "https://sepolia.basescan.org",
  },
  8453: {
    name: "Base Mainnet",
    rpcUrl: "https://mainnet.base.org",
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    explorerBaseUrl: "https://basescan.org",
  },
};

export function isValidEvmAddress(addr) {
  const s = String(addr || "").trim();
  return EVM_ADDRESS_RE.test(s) && s.toLowerCase() !== ZERO_ADDRESS;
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
  return BigInt(hex);
}

/**
 * Builds canonical EIP-712 typed data for StreamyAdminSplitter.setSharesMultiMeta.
 * Matches exact contract typehash order: (updates, nonce, deadline).
 */
export function buildSetSharesTypedData({ chainId, splitterAddress, updates, nonce, deadline }) {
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
      name: "StreamyAdminSplitter",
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
