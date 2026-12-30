import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { publicReviewerHandle } from "../api/validation.js";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  isClaimableSolanaWallet,
  isValidEvmAddress,
} from "../revenue/splitter.js";
import { getSolanaNetwork } from "../solana/config.js";
import { normalizeTxRef, resolveCanonicalSolanaUsdcMint } from "../usdc/escrow.js";

export function buildTipExplorerUrl({ chainFamily, network, chainId, txRef }) {
  const family = String(chainFamily || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const sig = normalizeTxRef(txRef, family);
  if (!sig) return "";
  if (family === "evm") {
    const cfg = EVM_CHAIN_CONFIG[Number(chainId || 8453)];
    const base = cfg?.explorerBaseUrl || "https://basescan.org";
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
      const destFamily = String(dest.chain_family || dest.chainFamily || "").toLowerCase();
      if (!solanaWallet && destFamily === "solana" && isClaimableSolanaWallet(addr)) {
        solanaWallet = addr;
      }
      if (!evmWallet && destFamily !== "solana" && isValidEvmAddress(addr)) {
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
    const destFamily = String(dest.chain_family || dest.chainFamily || "").toLowerCase();
    if (!solanaWallet && destFamily === "solana" && isClaimableSolanaWallet(addr)) {
      solanaWallet = addr;
    }
    if (!evmWallet && destFamily !== "solana" && isValidEvmAddress(addr)) {
      evmWallet = addr;
    }
  }

  const u = (db.users || []).find((x) => x.id === uid);
  const userWallet = String(u?.wallet || "").trim();
  if (!solanaWallet && isClaimableSolanaWallet(userWallet)) solanaWallet = userWallet;
  if (!evmWallet && isValidEvmAddress(userWallet)) evmWallet = userWallet;

  return { solanaWallet, evmWallet };
}

/**
 * Verifies that any referenced `videoId` belongs to `toUserId` and any referenced `reviewId`
 * was authored by `toUserId` (returning 404 if nonexistent or 400 on ownership mismatch).
 */
export async function verifyTipTargetOwnership({ videoId = "", reviewId = "", toUserId }) {
  const cleanTo = String(toUserId || "").trim();
  const cleanVid = String(videoId || "").trim();
  const cleanRev = String(reviewId || "").trim();
  if (!cleanTo) return { ok: false, status: 400, error: "Recipient user is required." };

  if (cleanVid) {
    let ownerId = "";
    if (hasDatabase()) {
      const res = await sql("select user_id from rmv_videos where id = $1 limit 1", [cleanVid]);
      if (!res.rows.length) {
        return { ok: false, status: 404, error: "Referenced video not found." };
      }
      ownerId = String(res.rows[0].user_id || "").trim();
    } else {
      const vid = (getStore().videos || []).find((v) => v.id === cleanVid);
      if (!vid) {
        return { ok: false, status: 404, error: "Referenced video not found." };
      }
      ownerId = String(vid.user_id || vid.userId || "").trim();
    }
    if (ownerId !== cleanTo) {
      return {
        ok: false,
        status: 400,
        error: "Recipient does not match the owner of the referenced video.",
      };
    }
  }

  if (cleanRev) {
    let reviewerId = "";
    if (hasDatabase()) {
      const res = await sql("select reviewer_user_id from rmv_reviews where id = $1 limit 1", [
        cleanRev,
      ]);
      if (!res.rows.length) {
        return { ok: false, status: 404, error: "Referenced review not found." };
      }
      reviewerId = String(res.rows[0].reviewer_user_id || "").trim();
    } else {
      const rev = (getStore().reviews || []).find((r) => r.id === cleanRev);
      if (!rev) {
        return { ok: false, status: 404, error: "Referenced review not found." };
      }
      reviewerId = String(rev.reviewer_user_id || rev.reviewerUserId || "").trim();
    }
    if (reviewerId !== cleanTo) {
      return {
        ok: false,
        status: 400,
        error: "Recipient does not match the author of the referenced review.",
      };
    }
  }

  return { ok: true };
}

function matchesTxRef(stored, normalizedTarget, isEvm) {
  const s = String(stored || "").trim();
  if (!s) return false;
  return isEvm ? s.toLowerCase() === normalizedTarget : s === normalizedTarget;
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
  const family = String(chainFamily || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const cleanToUser = String(toUserId || "").trim();
  const cleanTxRef = normalizeTxRef(txRef, family).slice(0, 140);
  const rawToWallet = String(toWallet || "").trim();
  const rawFromWallet = String(fromWallet || "").trim().slice(0, 128);
  const cleanToWallet = family === "evm" ? rawToWallet.toLowerCase() : rawToWallet;
  const cleanFromWallet = family === "evm" ? rawFromWallet.toLowerCase() : rawFromWallet;
  const cleanNote = String(note || "").trim().slice(0, 280);
  const cents = Math.floor(Number(amountCents || 0));

  if (!cleanToUser) return { ok: false, error: "Recipient user is required." };
  if (!cleanTxRef || cleanTxRef.length < 10) {
    return { ok: false, error: "Valid on-chain transaction signature/hash is required." };
  }
  if (!Number.isFinite(cents) || cents < 10 || cents > 100_000_00) {
    return { ok: false, error: "Tip amount must be between $0.10 and $100,000.00 USDC." };
  }
  if (cleanFromWallet && cleanToWallet && cleanFromWallet.toLowerCase() === cleanToWallet.toLowerCase()) {
    return { ok: false, error: "You cannot tip your own wallet." };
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
    family === "evm" && EVM_CHAIN_CONFIG[Number(chainId)]
      ? Number(chainId)
      : family === "evm"
        ? 8453
        : null;

  const id = createId("tip");
  const nowIso = new Date().toISOString();
  const isEvm = family === "evm";

  if (hasDatabase()) {
    try {
      const txRes = await withTransaction(async (txSql) => {
        const spentDup = isEvm
          ? await txSql(
              "select tx_ref from rmv_spent_tx_refs where lower(tx_ref) = $1 limit 1",
              [cleanTxRef],
            )
          : await txSql("select tx_ref from rmv_spent_tx_refs where tx_ref = $1 limit 1", [
              cleanTxRef,
            ]);
        if (spentDup.rows.length > 0) {
          return { ok: false, error: "This transaction has already been recorded." };
        }

        const escrowDup = isEvm
          ? await txSql(
              "select id from rmv_escrow_intents where lower(tx_ref) = $1 limit 1",
              [cleanTxRef],
            )
          : await txSql("select id from rmv_escrow_intents where tx_ref = $1 limit 1", [
              cleanTxRef,
            ]);
        if (escrowDup.rows.length > 0) {
          return {
            ok: false,
            error: "This transaction has already been used to fund a bounty.",
          };
        }

        const tipDup = isEvm
          ? await txSql("select id from rmv_tips where lower(tx_ref) = $1 limit 1", [cleanTxRef])
          : await txSql("select id from rmv_tips where tx_ref = $1 limit 1", [cleanTxRef]);
        if (tipDup.rows.length > 0) {
          return { ok: false, error: "This transaction has already been recorded as a tip." };
        }

        await txSql(
          `insert into rmv_spent_tx_refs (tx_ref, kind, ref_id)
           values ($1, 'usdc_tip', $2)`,
          [cleanTxRef, id],
        );
        await txSql(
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
        await txSql(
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
        return { ok: true };
      });
      if (!txRes.ok) return txRes;
    } catch (err) {
      if (err?.code === "23505") {
        return { ok: false, error: "This transaction has already been recorded as a tip." };
      }
      throw err;
    }
  } else {
    const db = getStore();
    if (!db.tips) db.tips = [];
    if (!db.spentTxRefs) db.spentTxRefs = [];
    if (
      db.spentTxRefs.some((x) =>
        matchesTxRef(typeof x === "string" ? x : x?.tx_ref, cleanTxRef, isEvm),
      ) ||
      db.tips.some((t) => matchesTxRef(t?.tx_ref, cleanTxRef, isEvm)) ||
      (db.escrowIntents || []).some((e) => matchesTxRef(e?.tx_ref, cleanTxRef, isEvm))
    ) {
      return { ok: false, error: "This transaction has already been recorded as a tip." };
    }
    db.spentTxRefs.push({
      tx_ref: cleanTxRef,
      kind: "usdc_tip",
      ref_id: id,
      created_at: nowIso,
    });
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

  let totalCents = 0;
  let count = 0;
  let recentRows = [];

  if (hasDatabase()) {
    let whereCol = "";
    let whereVal = "";
    if (rid) {
      whereCol = "review_id";
      whereVal = rid;
    } else if (vid) {
      whereCol = "video_id";
      whereVal = vid;
    } else if (uid) {
      whereCol = "to_user_id";
      whereVal = uid;
    }

    if (whereCol) {
      const [aggRes, recRes] = await Promise.all([
        sql(
          `select count(*)::int as cnt, coalesce(sum(amount_cents), 0)::bigint as total_cents
           from rmv_tips where ${whereCol} = $1`,
          [whereVal],
        ),
        sql(`select * from rmv_tips where ${whereCol} = $1 order by created_at desc limit 10`, [
          whereVal,
        ]),
      ]);
      count = Number(aggRes.rows[0]?.cnt || 0);
      totalCents = Number(aggRes.rows[0]?.total_cents || 0);
      recentRows = recRes.rows;
    }
  } else {
    const all = getStore().tips || [];
    const matching = all
      .filter((t) =>
        rid ? t.review_id === rid : vid ? t.video_id === vid : uid ? t.to_user_id === uid : false,
      )
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    count = matching.length;
    totalCents = matching.reduce((sum, r) => sum + Number(r.amount_cents || 0), 0);
    recentRows = matching.slice(0, 10);
  }

  const activeSolNet = getSolanaNetwork();
  const canonicalSol = resolveCanonicalSolanaUsdcMint(activeSolNet);
  const resolvedSolNet = canonicalSol.ok ? canonicalSol.network : activeSolNet;
  const resolvedSolMint = canonicalSol.ok
    ? canonicalSol.usdcMint
    : SOLANA_NETWORK_CONFIG[resolvedSolNet === "mainnet-beta" ? "mainnet-beta" : "devnet"].usdcMint;

  return {
    totalCents,
    count,
    recent: recentRows.map((r) => ({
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
    solanaNetwork: resolvedSolNet,
    solanaUsdcMint: resolvedSolMint,
  };
}
