import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import bs58 from "bs58";
import {
  centsToLamports,
  getEscrowTreasuryAddress,
  getSolanaRpcUrl,
  getTreasuryKeypairSecret,
  parsePublicKey,
} from "./config.js";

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

/**
 * Verify a confirmed transfer of at least `minLamports` from `fromWallet` to escrow treasury.
 */
export async function verifyEscrowFundingTx({ signature, fromWallet, minLamports }) {
  if (!signature || !fromWallet) {
    return { ok: false, error: "signature and fromWallet required" };
  }
  const treasury = getEscrowTreasuryAddress();
  if (!treasury) return { ok: false, error: "SOLANA_ESCROW_TREASURY not configured" };

  const conn = getConnection();
  let tx;
  try {
    tx = await conn.getParsedTransaction(signature, { maxSupportedTransactionVersion: 0 });
  } catch (e) {
    return { ok: false, error: e?.message || "Failed to fetch transaction" };
  }
  if (!tx?.meta || tx.meta.err) {
    return { ok: false, error: "Transaction not found or failed" };
  }

  const fromPk = parsePublicKey(fromWallet);
  const treasuryPk = parsePublicKey(treasury);
  if (!fromPk || !treasuryPk) return { ok: false, error: "Invalid wallet or treasury address" };

  let received = 0;
  const accountKeys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
  const treasuryIdx = accountKeys.indexOf(treasuryPk.toBase58());
  if (treasuryIdx >= 0 && tx.meta.postBalances && tx.meta.preBalances) {
    received = tx.meta.postBalances[treasuryIdx] - tx.meta.preBalances[treasuryIdx];
  }

  if (received < minLamports) {
    return { ok: false, error: `Insufficient lamports received (${received} < ${minLamports})` };
  }

  const involvedFrom = accountKeys.includes(fromPk.toBase58());
  if (!involvedFrom) {
    return { ok: false, error: "Funding wallet not in transaction" };
  }

  return { ok: true, lamports: received, signature };
}

/** Send SOL from treasury to reviewer wallet. */
export async function sendSolPayout({ toWallet, lamports, memo = "" }) {
  const treasury = loadTreasuryKeypair();
  if (!treasury) return { ok: false, error: "SOLANA_TREASURY_SECRET_KEY not configured" };

  const toPk = parsePublicKey(toWallet);
  if (!toPk) return { ok: false, error: "Invalid recipient wallet" };
  if (lamports < 1) return { ok: false, error: "Amount too small" };

  const conn = getConnection();
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: treasury.publicKey,
      toPubkey: toPk,
      lamports,
    }),
  );

  try {
    const sig = await sendAndConfirmTransaction(conn, tx, [treasury], { commitment: "confirmed" });
    return { ok: true, signature: sig, lamports, memo };
  } catch (e) {
    return { ok: false, error: e?.message || "Transfer failed" };
  }
}

export function buildEscrowFundingParams(amountCents) {
  const treasury = getEscrowTreasuryAddress();
  const lamports = centsToLamports(amountCents);
  return {
    treasuryAddress: treasury,
    lamports,
    rpcUrl: getSolanaRpcUrl(),
    network: getSolanaRpcUrl().includes("devnet") ? "devnet" : "mainnet-beta",
  };
}

export { centsToLamports };
