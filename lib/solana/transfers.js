import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  centsToLamports,
  getEscrowTreasuryAddress,
  getPublicSolanaRpcUrl,
  getSolanaNetwork,
  getSolanaRpcUrl,
  getTreasuryKeypairSecret,
  isHeliusRpcUrl,
  parsePublicKey,
  redactRpcApiKey,
} from "./config.js";
import { isClaimableSolanaWallet } from "../revenue/splitter.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  resolveCanonicalSolanaUsdcMint,
} from "../usdc/escrow.js";

const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export const MAX_PRIORITY_FEE_MICRO_LAMPORTS = 200_000;
export const SOL_PAYOUT_COMPUTE_UNIT_LIMIT = 50_000;
export const SPL_USDC_PAYOUT_COMPUTE_UNIT_LIMIT = 120_000;

/**
 * Estimates a dynamic Solana priority fee in microLamports via Helius `getPriorityFeeEstimate`
 * (`priorityLevel: "Medium"`, `recommended: true`), capped at `maxMicroLamports` (default 200,000).
 * Falls back cleanly to `0` on non-Helius RPCs, devnet/testnet, or upstream errors.
 */
export async function getDynamicPriorityFeeMicroLamports(
  accountKeys = [],
  {
    rpcUrl = getSolanaRpcUrl(),
    network = getSolanaNetwork(),
    fetchImpl = globalThis.fetch,
    maxMicroLamports = MAX_PRIORITY_FEE_MICRO_LAMPORTS,
    timeoutMs = 3_500,
  } = {},
) {
  const cleanNet = String(network || "").trim().toLowerCase();
  if (cleanNet !== "mainnet-beta" && cleanNet !== "mainnet") {
    return 0;
  }
  const cleanRpc = String(rpcUrl || "").trim();
  if (!cleanRpc || !isHeliusRpcUrl(cleanRpc) || typeof fetchImpl !== "function") {
    return 0;
  }

  const normalizedKeys = Array.from(
    new Set(
      (Array.isArray(accountKeys) ? accountKeys : [])
        .map((k) => (typeof k === "string" ? k.trim() : k?.toBase58?.() || ""))
        .filter(Boolean),
    ),
  );

  const cap =
    Number.isFinite(Number(maxMicroLamports)) && Number(maxMicroLamports) > 0
      ? Math.floor(Number(maxMicroLamports))
      : MAX_PRIORITY_FEE_MICRO_LAMPORTS;

  try {
    const res = await fetchImpl(cleanRpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "rmv-priority-fee",
        method: "getPriorityFeeEstimate",
        params: [
          {
            ...(normalizedKeys.length > 0 ? { accountKeys: normalizedKeys } : {}),
            options: {
              priorityLevel: "Medium",
              recommended: true,
            },
          },
        ],
      }),
    });
    if (!res?.ok) {
      console.warn(
        `[solana/transfers] Helius priority fee estimate HTTP ${res?.status || "error"} (${redactRpcApiKey(cleanRpc)})`,
      );
      return 0;
    }
    const json = await res.json().catch(() => null);
    if (json?.error) {
      console.warn(
        "[solana/transfers] Helius priority fee estimate RPC error:",
        redactRpcApiKey(json.error?.message || JSON.stringify(json.error)),
      );
      return 0;
    }
    const rawEstimate = Number(json?.result?.priorityFeeEstimate);
    if (!Number.isFinite(rawEstimate) || rawEstimate <= 0) {
      return 0;
    }
    return Math.min(cap, Math.max(0, Math.ceil(rawEstimate)));
  } catch (err) {
    console.warn(
      "[solana/transfers] Helius priority fee estimate failed:",
      redactRpcApiKey(err?.message || String(err || "unknown error")),
    );
    return 0;
  }
}

/** Builds ComputeBudget limit + price instructions to prepend to outgoing payout transactions. */
export function buildPayoutComputeBudgetInstructions({
  computeUnitLimit = SOL_PAYOUT_COMPUTE_UNIT_LIMIT,
  microLamports = 0,
} = {}) {
  const units = Math.max(1_000, Math.floor(Number(computeUnitLimit) || SOL_PAYOUT_COMPUTE_UNIT_LIMIT));
  const price = Math.max(0, Math.min(MAX_PRIORITY_FEE_MICRO_LAMPORTS, Math.floor(Number(microLamports) || 0)));
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price }),
  ];
}

export function getConnection() {
  return new Connection(getSolanaRpcUrl(), "confirmed");
}

export function loadTreasuryKeypair() {
  const secret = getTreasuryKeypairSecret();
  if (!secret) return null;
  try {
    const decoded = bs58.decode(secret);
    return Keypair.fromSecretKey(decoded);
  } catch {
    try {
      const arr = JSON.parse(secret);
      return Keypair.fromSecretKey(Uint8Array.from(arr));
    } catch {
      return null;
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Verify a confirmed SOL transfer of at least `minLamports` signed by `fromWallet` to escrow treasury.
 * Retries briefly to absorb RPC indexing lag after wallet submission.
 */
export async function verifyEscrowFundingTx({ signature, fromWallet, minLamports }) {
  if (!signature || !fromWallet) {
    return { ok: false, error: "signature and fromWallet required" };
  }
  const requiredLamports = Number(minLamports || 0);
  if (!Number.isFinite(requiredLamports) || requiredLamports < 1) {
    return { ok: false, error: "Invalid minimum funding amount" };
  }
  const treasury = getEscrowTreasuryAddress();
  if (!treasury) return { ok: false, error: "SOLANA_ESCROW_TREASURY not configured" };

  const fromPk = parsePublicKey(fromWallet);
  const treasuryPk = parsePublicKey(treasury);
  if (!fromPk || !treasuryPk) return { ok: false, error: "Invalid wallet or treasury address" };

  const fromStr = fromPk.toBase58();
  const treasuryStr = treasuryPk.toBase58();

  const conn = getConnection();
  let tx = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      tx = await conn.getParsedTransaction(signature, {
        maxSupportedTransactionVersion: 0,
        commitment: "confirmed",
      });
      if (tx) break;
    } catch (e) {
      lastErr = e;
    }
    if (attempt < 3) await sleep(1200 * (attempt + 1));
  }
  if (!tx?.meta || tx.meta.err) {
    const safeErr = lastErr ? redactRpcApiKey(lastErr.message || String(lastErr)) : "";
    if (safeErr) {
      console.error("[solana/transfers] verifyEscrowFundingTx RPC error:", safeErr);
    }
    return {
      ok: false,
      error: safeErr || "Transaction not confirmed yet or failed on-chain",
    };
  }

  // 1. Prefer exact parsed SystemProgram.transfer instruction verification
  const instructions = tx.transaction.message.instructions || [];
  let matchedTransferLamports = 0;
  for (const ix of instructions) {
    if (ix?.program === "system" && ix?.parsed?.type === "transfer") {
      const info = ix.parsed.info || {};
      if (info.source === fromStr && info.destination === treasuryStr) {
        matchedTransferLamports += Number(info.lamports || 0);
      }
    }
  }

  // 2. Verify fromWallet is an actual transaction signer & balance deltas agree
  const staticKeys = tx.transaction.message.accountKeys || [];
  const signerEntry = staticKeys.find((k) => {
    const keyStr = typeof k === "string" ? k : k?.pubkey?.toBase58?.() || String(k?.pubkey || "");
    return keyStr === fromStr && Boolean(k?.signer);
  });
  if (!signerEntry) {
    return { ok: false, error: "Funding wallet did not sign this transaction" };
  }

  const allAccountStrings = [
    ...staticKeys.map((k) => (typeof k === "string" ? k : k?.pubkey?.toBase58?.() || String(k?.pubkey || ""))),
    ...(tx.meta.loadedAddresses?.writable || []).map((k) => (typeof k === "string" ? k : k.toBase58())),
    ...(tx.meta.loadedAddresses?.readonly || []).map((k) => (typeof k === "string" ? k : k.toBase58())),
  ];

  const treasuryIdx = allAccountStrings.indexOf(treasuryStr);
  const fromIdx = allAccountStrings.indexOf(fromStr);

  let received = 0;
  let spent = 0;
  if (treasuryIdx >= 0 && tx.meta.postBalances && tx.meta.preBalances) {
    received = tx.meta.postBalances[treasuryIdx] - tx.meta.preBalances[treasuryIdx];
  }
  if (fromIdx >= 0 && tx.meta.postBalances && tx.meta.preBalances) {
    spent = tx.meta.preBalances[fromIdx] - tx.meta.postBalances[fromIdx];
  }

  const verifiedAmount = matchedTransferLamports > 0 ? Math.min(matchedTransferLamports, received) : received;
  if (verifiedAmount < requiredLamports) {
    return {
      ok: false,
      error: `Insufficient lamports received (${verifiedAmount} < ${requiredLamports})`,
    };
  }
  if (spent < requiredLamports) {
    return {
      ok: false,
      error: "Funding wallet balance did not decrease by required bounty amount",
    };
  }

  return { ok: true, lamports: verifiedAmount, signature };
}

/** Send SOL from treasury to reviewer wallet, attaching an on-chain Memo instruction when provided. */
export async function sendSolPayout({ toWallet, lamports, memo = "" }) {
  const treasury = loadTreasuryKeypair();
  if (!treasury) return { ok: false, error: "SOLANA_TREASURY_SECRET_KEY not configured" };

  const cleanWallet = String(toWallet || "").trim();
  const toPk = parsePublicKey(cleanWallet);
  if (!toPk || !isClaimableSolanaWallet(cleanWallet)) {
    return { ok: false, error: "Invalid or non-claimable Solana recipient wallet" };
  }
  if (!Number.isFinite(Number(lamports)) || lamports < 1) return { ok: false, error: "Amount too small" };

  const rpcUrl = getSolanaRpcUrl();
  const network = getSolanaNetwork();
  const priorityFeeMicroLamports = await getDynamicPriorityFeeMicroLamports(
    [treasury.publicKey, toPk],
    { rpcUrl, network },
  );

  const conn = new Connection(rpcUrl, "confirmed");
  const tx = new Transaction();
  tx.add(
    ...buildPayoutComputeBudgetInstructions({
      computeUnitLimit: SOL_PAYOUT_COMPUTE_UNIT_LIMIT,
      microLamports: priorityFeeMicroLamports,
    }),
  );
  tx.add(
    SystemProgram.transfer({
      fromPubkey: treasury.publicKey,
      toPubkey: toPk,
      lamports: Math.floor(lamports),
    }),
  );

  const cleanMemo = String(memo || "").trim().slice(0, 256);
  if (cleanMemo) {
    tx.add(
      new TransactionInstruction({
        keys: [{ pubkey: treasury.publicKey, isSigner: true, isWritable: false }],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(cleanMemo, "utf8"),
      }),
    );
  }

  try {
    const sig = await sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
    return {
      ok: true,
      signature: sig,
      lamports: Math.floor(lamports),
      asset: "SOL",
      memo: cleanMemo,
      priorityFeeMicroLamports,
    };
  } catch (e) {
    const safeError = redactRpcApiKey(e?.message || "Transfer failed");
    console.error("[solana/transfers] sendSolPayout failed:", safeError);
    return { ok: false, error: safeError };
  }
}

/**
 * Send canonical SPL USDC from treasury to reviewer wallet, idempotently creating the
 * recipient's Associated Token Account if needed and using TransferChecked (6 decimals).
 */
export async function sendSolanaSplUsdcPayout({
  toWallet,
  amountMicroUsdc,
  network = getSolanaNetwork(),
  memo = "",
}) {
  const treasury = loadTreasuryKeypair();
  if (!treasury) return { ok: false, error: "SOLANA_TREASURY_SECRET_KEY not configured" };

  const cleanWallet = String(toWallet || "").trim();
  const toPk = parsePublicKey(cleanWallet);
  if (!toPk || !isClaimableSolanaWallet(cleanWallet)) {
    return { ok: false, error: "Invalid or non-claimable Solana recipient wallet" };
  }

  let amt = 0n;
  try {
    amt =
      typeof amountMicroUsdc === "bigint"
        ? amountMicroUsdc
        : BigInt(Math.floor(Number(amountMicroUsdc || 0)));
  } catch {
    amt = 0n;
  }
  if (amt <= 0n) {
    return { ok: false, error: "SPL USDC payout amount too small" };
  }

  const canonical = resolveCanonicalSolanaUsdcMint(network);
  if (!canonical.ok) {
    return { ok: false, error: canonical.error };
  }

  const mint = canonical.usdcMint;
  const sourceAta = deriveAssociatedTokenAddress(treasury.publicKey, mint);
  const destAta = deriveAssociatedTokenAddress(toPk, mint);

  const rpcUrl =
    canonical.network === getSolanaNetwork() ? getSolanaRpcUrl() : canonical.config.rpcUrl;
  const priorityFeeMicroLamports = await getDynamicPriorityFeeMicroLamports(
    [treasury.publicKey, toPk, sourceAta, destAta, mint],
    { rpcUrl, network: canonical.network },
  );

  const tx = new Transaction();
  tx.add(
    ...buildPayoutComputeBudgetInstructions({
      computeUnitLimit: SPL_USDC_PAYOUT_COMPUTE_UNIT_LIMIT,
      microLamports: priorityFeeMicroLamports,
    }),
  );
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction({
      payer: treasury.publicKey,
      ata: destAta,
      owner: toPk,
      mint,
    }),
  );
  tx.add(
    createSplTransferCheckedInstruction({
      sourceAta,
      mint,
      destinationAta: destAta,
      owner: treasury.publicKey,
      amountMicroUsdc: amt,
    }),
  );

  const cleanMemo = String(memo || "").trim().slice(0, 256);
  if (cleanMemo) {
    tx.add(
      new TransactionInstruction({
        keys: [{ pubkey: treasury.publicKey, isSigner: true, isWritable: false }],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(cleanMemo, "utf8"),
      }),
    );
  }

  const conn = new Connection(rpcUrl, "confirmed");

  try {
    const sig = await sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
    return {
      ok: true,
      signature: sig,
      microUsdc: amt.toString(),
      mintAddress: mint,
      network: canonical.network,
      asset: "USDC",
      memo: cleanMemo,
      priorityFeeMicroLamports,
    };
  } catch (e) {
    const safeError = redactRpcApiKey(e?.message || "SPL USDC transfer failed");
    console.error("[solana/transfers] sendSolanaSplUsdcPayout failed:", safeError);
    return { ok: false, error: safeError };
  }
}

export function buildEscrowFundingParams(amountCents) {
  const treasury = getEscrowTreasuryAddress();
  const lamports = centsToLamports(amountCents);
  return {
    treasuryAddress: treasury,
    lamports,
    rpcUrl: getPublicSolanaRpcUrl(),
    network: getSolanaNetwork(),
  };
}

export { centsToLamports };
