import { hasDatabase, sql } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { publicReviewerHandle } from "../api/validation.js";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  isClaimableSolanaWallet,
  isValidEvmAddress,
} from "../revenue/splitter.js";
import { getSolanaNetwork } from "../solana/config.js";

export function buildTipExplorerUrl({ chainFamily, network, chainId, txRef }) {
  const sig = String(txRef || "").trim();
  if (!sig) return "";
  if (chainFamily === "evm") {
    const cfg = EVM_CHAIN_CONFIG[Number(chainId || 8453)];
    const base = cfg?.explorer || "https://basescan.org";
    return `${base}/tx/${encodeURIComponent(sig)}`;
  }
  const cluster = network === "mainnet-beta" ? "" : "?cluster=devnet";
  return `https://solscan.io/tx/${encodeURIComponent(sig)}${cluster}`;
}

/**
 * Resolves a user's claimable Solana and EVM USDC tip wallets from saved payout accounts,
 * payout destinations, and their Privy user wallet — rejecting any executable Solana program IDs.
 */
export async function resolveRecipientTipWallets(userId) {
  const uid = String(userId || "").trim();
  if (!uid) return { solanaWallet: "", evmWallet: "" };

  let solanaWallet = "";
  let evmWallet = "";

  if (hasDatabase()) {
    const [acctRes, destRes, userRes] = await Promise.all([
      sql(
        `select handle from rmv_payout_accounts
         where user_id = $1 and status = 'active'
         order by is_default desc, created_at desc
         limit 10`,
        [uid],
      ),
      sql("select address, chain_family from rmv_payout_destinations where user_id = $1 limit 1", [
        uid,
      ]),
      sql("select wallet from rmv_users where id = $1 limit 1", [uid]),
    ]);

    for (const row of acctRes.rows) {
      const addr = String(row.handle || "").trim();
      if (!solanaWallet && isClaimableSolanaWallet(addr)) solanaWallet = addr;
      if (!evmWallet && isValidEvmAddress(addr)) evmWallet = addr;
    }

    const dest = destRes.rows[0];
    if (dest?.address) {
      const addr = String(dest.address).trim();
      if (!solanaWallet && dest.chain_family === "solana" && isClaimableSolanaWallet(addr)) {
        solanaWallet = addr;
      }
      if (!evmWallet && dest.chain_family !== "solana" && isValidEvmAddress(addr)) {
        evmWallet = addr;
      }
    }

    const userWallet = String(userRes.rows[0]?.wallet || "").trim();
    if (!solanaWallet && isClaimableSolanaWallet(userWallet)) solanaWallet = userWallet;
    if (!evmWallet && isValidEvmAddress(userWallet)) evmWallet = userWallet;

    return { solanaWallet, evmWallet };
  }

  const db = getStore();
  const accts = (db.payoutAccounts || [])
    .filter((a) => (a.userId || a.user_id) === uid && a.status === "active")
    .sort((a, b) => Number(b.is_default) - Number(a.is_default));
  for (const a of accts) {
    const addr = String(a.handle || "").trim();
    if (!solanaWallet && isClaimableSolanaWallet(addr)) solanaWallet = addr;
    if (!evmWallet && isValidEvmAddress(addr)) evmWallet = addr;
  }

  const dest = (db.payoutDestinations || []).find((d) => (d.userId || d.user_id) === uid);
  if (dest?.address) {
    const addr = String(dest.address).trim();
    if (!solanaWallet && dest.chain_family === "solana" && isClaimableSolanaWallet(addr)) {
      solanaWallet = addr;
    }
    if (!evmWallet && dest.chain_family !== "solana" && isValidEvmAddress(addr)) {
      evmWallet = addr;
    }
  }

  const u = (db.users || []).find((x) => x.id === uid);
  const userWallet = String(u?.wallet || "").trim();
  if (!solanaWallet && isClaimableSolanaWallet(userWallet)) solanaWallet = userWallet;
  if (!evmWallet && isValidEvmAddress(userWallet)) evmWallet = userWallet;

  return { solanaWallet, evmWallet };
}

export async function recordUsdcTip({
  fromUserId = "",
  toUserId,
  videoId = "",
  reviewId = "",
  amountCents,
  chainFamily = "solana",
  network = "",
  chainId = null,
  fromWallet = "",
  toWallet,
  txRef,
  note = "",
}) {
  const cleanToUser = String(toUserId || "").trim();
  const cleanTxRef = String(txRef || "").trim().slice(0, 140);
  const cleanToWallet = String(toWallet || "").trim();
  const cleanFromWallet = String(fromWallet || "").trim().slice(0, 128);
  const cleanNote = String(note || "").trim().slice(0, 280);
  const cents = Math.floor(Number(amountCents || 0));
  const family = String(chainFamily || "solana").toLowerCase() === "evm" ? "evm" : "solana";

  if (!cleanToUser) return { ok: false, error: "Recipient user is required." };
  if (!cleanTxRef || cleanTxRef.length < 10) {
    return { ok: false, error: "Valid on-chain transaction signature/hash is required." };
  }
  if (!Number.isFinite(cents) || cents < 10 || cents > 100_000_00) {
    return { ok: false, error: "Tip amount must be between $0.10 and $100,000.00 USDC." };
  }

  if (family === "solana") {
    if (!isClaimableSolanaWallet(cleanToWallet)) {
      return { ok: false, error: "Invalid Solana recipient wallet address." };
    }
  } else {
    if (!isValidEvmAddress(cleanToWallet)) {
      return { ok: false, error: "Invalid Ethereum/Base recipient wallet address." };
    }
  }

  const resolvedNetwork =
    family === "solana"
      ? network === "mainnet-beta"
        ? "mainnet-beta"
        : getSolanaNetwork()
      : "";
  const resolvedChainId =
    family === "evm" && EVM_CHAIN_CONFIG[Number(chainId)] ? Number(chainId) : family === "evm" ? 8453 : null;

  const id = createId("tip");
  const nowIso = new Date().toISOString();

  if (hasDatabase()) {
    try {
      await sql(
        `insert into rmv_tips
           (id, from_user_id, to_user_id, video_id, review_id, amount_cents, asset, chain_family, network, chain_id, from_wallet, to_wallet, tx_ref, note)
         values ($1,$2,$3,$4,$5,$6,'USDC',$7,$8,$9,$10,$11,$12,$13)`,
        [
          id,
          String(fromUserId || "").trim(),
          cleanToUser,
          String(videoId || "").trim(),
          String(reviewId || "").trim(),
          cents,
          family,
          resolvedNetwork,
          resolvedChainId,
          cleanFromWallet,
          cleanToWallet,
          cleanTxRef,
          cleanNote,
        ],
      );
      await sql(
        `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
         values ($1,$2,'usdc_tip',$3,$4,'credit','posted',$5::jsonb)`,
        [
          createId("led"),
          cleanToUser,
          id,
          cents,
          JSON.stringify({
            videoId: String(videoId || "").trim(),
            reviewId: String(reviewId || "").trim(),
            chainFamily: family,
            txRef: cleanTxRef,
          }),
        ],
      );
    } catch (err) {
      if (err?.code === "23505") {
        return { ok: false, error: "This transaction has already been recorded as a tip." };
      }
      throw err;
    }
  } else {
    const db = getStore();
    if (!db.tips) db.tips = [];
    if (db.tips.some((t) => t.tx_ref === cleanTxRef)) {
      return { ok: false, error: "This transaction has already been recorded as a tip." };
    }
    db.tips.push({
      id,
      from_user_id: String(fromUserId || "").trim(),
      to_user_id: cleanToUser,
      video_id: String(videoId || "").trim(),
      review_id: String(reviewId || "").trim(),
      amount_cents: cents,
      asset: "USDC",
      chain_family: family,
      network: resolvedNetwork,
      chain_id: resolvedChainId,
      from_wallet: cleanFromWallet,
      to_wallet: cleanToWallet,
      tx_ref: cleanTxRef,
      note: cleanNote,
      created_at: nowIso,
    });
    db.walletLedger.push({
      id: createId("led"),
      userId: cleanToUser,
      user_id: cleanToUser,
      ref_type: "usdc_tip",
      ref_id: id,
      amount_cents: cents,
      direction: "credit",
      status: "posted",
      metadata: { videoId, reviewId, chainFamily: family, txRef: cleanTxRef },
      created_at: nowIso,
    });
  }

  return {
    ok: true,
    tip: {
      id,
      amountCents: cents,
      asset: "USDC",
      chainFamily: family,
      network: resolvedNetwork,
      chainId: resolvedChainId,
      txRef: cleanTxRef,
      explorerUrl: buildTipExplorerUrl({
        chainFamily: family,
        network: resolvedNetwork,
        chainId: resolvedChainId,
        txRef: cleanTxRef,
      }),
      note: cleanNote,
      createdAt: nowIso,
    },
  };
}

export async function getTipSummary({ videoId = "", reviewId = "", toUserId = "" }) {
  const vid = String(videoId || "").trim();
  const rid = String(reviewId || "").trim();
  const uid = String(toUserId || "").trim();

  let rows = [];
  if (hasDatabase()) {
    if (rid) {
      const res = await sql(
        "select * from rmv_tips where review_id = $1 order by created_at desc limit 50",
        [rid],
      );
      rows = res.rows;
    } else if (vid) {
      const res = await sql(
        "select * from rmv_tips where video_id = $1 order by created_at desc limit 50",
        [vid],
      );
      rows = res.rows;
    } else if (uid) {
      const res = await sql(
        "select * from rmv_tips where to_user_id = $1 order by created_at desc limit 50",
        [uid],
      );
      rows = res.rows;
    }
  } else {
    const all = getStore().tips || [];
    rows = all
      .filter((t) => (rid ? t.review_id === rid : vid ? t.video_id === vid : uid ? t.to_user_id === uid : false))
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .slice(0, 50);
  }

  const totalCents = rows.reduce((sum, r) => sum + Number(r.amount_cents || 0), 0);
  return {
    totalCents,
    count: rows.length,
    recent: rows.slice(0, 10).map((r) => ({
      id: r.id,
      fromHandle: r.from_user_id ? publicReviewerHandle(r.from_user_id) : "supporter",
      amountCents: Number(r.amount_cents || 0),
      chainFamily: r.chain_family || "solana",
      note: r.note || "",
      txRef: r.tx_ref || "",
      explorerUrl: buildTipExplorerUrl({
        chainFamily: r.chain_family || "solana",
        network: r.network || "",
        chainId: r.chain_id,
        txRef: r.tx_ref || "",
      }),
      createdAt: r.created_at,
    })),
    solanaNetwork: getSolanaNetwork(),
    solanaUsdcMint:
      SOLANA_NETWORK_CONFIG[getSolanaNetwork() === "mainnet-beta" ? "mainnet-beta" : "devnet"]
        .usdcMint,
  };
}
