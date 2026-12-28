import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { isValidEvmAddress } from "../revenue/splitter.js";

export const SPL_TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
export const SPL_ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey(
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
);

export const ERC20_SELECTORS = {
  balanceOf: "0x70a08231", // balanceOf(address)
  transfer: "0xa9059cbb", // transfer(address,uint256)
};

// keccak256("Transfer(address,address,uint256)")
export const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const USDC_DECIMALS = 6;

/**
 * Normalizes transaction references across chains:
 * - Lowercases EVM 0x... hex hashes to prevent case-sensitivity replay bypasses
 * - Trims Solana Base58 signatures without altering case
 */
export function normalizeTxRef(txRef, chainFamily = "") {
  const clean = String(txRef || "").trim();
  if (!clean) return "";
  const family = String(chainFamily || "").trim().toLowerCase();
  if (family === "evm" || /^0x[0-9a-fA-F]+$/.test(clean)) {
    return clean.toLowerCase();
  }
  return clean;
}

/** 100 cents ($1.00) = 1,000,000 micro-USDC -> 1 cent = 10,000 micro-USDC. */
export function centsToMicroUsdc(amountCents) {
  const n = Math.floor(Number(amountCents) || 0);
  if (!Number.isFinite(n) || n <= 0) return 0n;
  return BigInt(n) * 10_000n;
}

export function formatMicroUsdc(microUsdc) {
  const bi = typeof microUsdc === "bigint" ? microUsdc : BigInt(microUsdc || 0);
  const whole = bi / 1_000_000n;
  const frac = (bi % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${whole.toString()}.${frac} USDC`;
}

function padEvmAddress(addr) {
  return String(addr).trim().toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

function padUint256(value) {
  const bi = typeof value === "bigint" ? value : BigInt(value || 0);
  if (bi < 0n) throw new Error("Amount must be non-negative");
  return bi.toString(16).padStart(64, "0");
}

export function encodeErc20BalanceOfCall(ownerAddress) {
  if (!isValidEvmAddress(ownerAddress)) throw new Error("Invalid EVM owner address");
  return `${ERC20_SELECTORS.balanceOf}${padEvmAddress(ownerAddress)}`;
}

export function encodeErc20TransferCall(toAddress, amountMicroUsdc) {
  if (!isValidEvmAddress(toAddress)) throw new Error("Invalid EVM recipient address");
  const amt = typeof amountMicroUsdc === "bigint" ? amountMicroUsdc : BigInt(amountMicroUsdc || 0);
  if (amt <= 0n) throw new Error("Transfer amount must be positive");
  return `${ERC20_SELECTORS.transfer}${padEvmAddress(toAddress)}${padUint256(amt)}`;
}

/** Deterministic SPL Associated Token Account PDA (no @solana/spl-token dependency needed). */
export function deriveAssociatedTokenAddress(ownerPubkey, mintPubkey) {
  const owner = ownerPubkey instanceof PublicKey ? ownerPubkey : new PublicKey(ownerPubkey);
  const mint = mintPubkey instanceof PublicKey ? mintPubkey : new PublicKey(mintPubkey);
  const [ata] = PublicKey.findProgramAddressSync(
    [owner.toBuffer(), SPL_TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    SPL_ASSOCIATED_TOKEN_PROGRAM_ID,
  );
  return ata;
}

/**
 * Builds SPL Associated Token Account `CreateIdempotent` instruction (opcode 1).
 * Creates `ata` if it does not exist, and succeeds cleanly if it already exists.
 */
export function createAssociatedTokenAccountIdempotentInstruction({
  payer,
  ata,
  owner,
  mint,
}) {
  const payerPk = payer instanceof PublicKey ? payer : new PublicKey(payer);
  const ataPk = ata instanceof PublicKey ? ata : new PublicKey(ata);
  const ownerPk = owner instanceof PublicKey ? owner : new PublicKey(owner);
  const mintPk = mint instanceof PublicKey ? mint : new PublicKey(mint);

  return new TransactionInstruction({
    programId: SPL_ASSOCIATED_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: payerPk, isSigner: true, isWritable: true },
      { pubkey: ataPk, isSigner: false, isWritable: true },
      { pubkey: ownerPk, isSigner: false, isWritable: false },
      { pubkey: mintPk, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: SPL_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Uint8Array.from([1]), // CreateIdempotent
  });
}

/**
 * Builds SPL Token `TransferChecked` instruction (opcode 12).
 * Layout: [12 (u8), amount (u64 LE), decimals (u8)]
 */
export function createSplTransferCheckedInstruction({
  sourceAta,
  mint,
  destinationAta,
  owner,
  amountMicroUsdc,
  decimals = USDC_DECIMALS,
}) {
  const sourcePk = sourceAta instanceof PublicKey ? sourceAta : new PublicKey(sourceAta);
  const mintPk = mint instanceof PublicKey ? mint : new PublicKey(mint);
  const destPk = destinationAta instanceof PublicKey ? destinationAta : new PublicKey(destinationAta);
  const ownerPk = owner instanceof PublicKey ? owner : new PublicKey(owner);
  const amt = typeof amountMicroUsdc === "bigint" ? amountMicroUsdc : BigInt(amountMicroUsdc || 0);
  if (amt <= 0n) throw new Error("SPL transfer amount must be positive");

  const data = new Uint8Array(10);
  const view = new DataView(data.buffer);
  data[0] = 12; // TokenInstruction.TransferChecked
  view.setBigUint64(1, amt, true);
  data[9] = Number(decimals) & 0xff;

  return new TransactionInstruction({
    programId: SPL_TOKEN_PROGRAM_ID,
    keys: [
      { pubkey: sourcePk, isSigner: false, isWritable: true },
      { pubkey: mintPk, isSigner: false, isWritable: false },
      { pubkey: destPk, isSigner: false, isWritable: true },
      { pubkey: ownerPk, isSigner: true, isWritable: false },
    ],
    data,
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Browser-safe Solana RPC endpoint: routes through our same-origin `/api/solana/rpc` proxy
 * so browser requests never hit Solana Foundation Mainnet's HTTP 403 Origin block.
 */
export function browserSolanaRpcUrl(fallbackRpcUrl = "") {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/solana/rpc`;
  }
  const hasKey = (u) => /([?&]api[-_]?key=|%3fapi[-_]?key%3d|%26api[-_]?key%3d)/i.test(String(u || ""));
  const explicit = String(fallbackRpcUrl || "").trim();
  if (explicit && !hasKey(explicit)) return explicit;
  const publicEnv = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").trim();
  if (publicEnv && !hasKey(publicEnv)) return publicEnv;
  const net = String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").trim().toLowerCase();
  if (net === "mainnet" || net === "mainnet-beta") {
    return "https://api.mainnet-beta.solana.com";
  }
  return "https://api.devnet.solana.com";
}

/**
 * Pure HTTP transaction confirmation poller (avoids WebSocket confirmTransaction hangs on RPC proxies).
 */
export async function waitForSolanaTxConfirmed(connection, signature, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const statusRes = await connection.getSignatureStatuses([signature], {
        searchTransactionHistory: true,
      });
      const st = statusRes?.value?.[0];
      if (st?.err) {
        throw new Error(`Solana transaction failed on-chain: ${JSON.stringify(st.err)}`);
      }
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
        return true;
      }
    } catch (err) {
      if (err?.message?.includes("failed on-chain")) throw err;
    }
    await sleep(1500);
  }
  return false;
}
