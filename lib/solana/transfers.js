import {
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
  parsePublicKey,
} from "./config.js";
import { isClaimableSolanaWallet } from "../revenue/splitter.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  resolveCanonicalSolanaUsdcMint,
} from "../usdc/escrow.js";

const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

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
    return {
      ok: false,
      error: lastErr?.message || "Transaction not confirmed yet or failed on-chain",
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

  const conn = getConnection();
  const tx = new Transaction().add(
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
    return { ok: true, signature: sig, lamports: Math.floor(lamports), asset: "SOL", memo: cleanMemo };
  } catch (e) {
    return { ok: false, error: e?.message || "Transfer failed" };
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

  const tx = new Transaction();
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

  const rpcUrl =
    canonical.network === getSolanaNetwork() ? getSolanaRpcUrl() : canonical.config.rpcUrl;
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
    };
  } catch (e) {
    return { ok: false, error: e?.message || "SPL USDC transfer failed" };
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
