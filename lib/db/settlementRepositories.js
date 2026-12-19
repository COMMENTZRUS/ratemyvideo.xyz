import { hasDatabase, sql, withTransaction } from "./client";
import { createId, getStore } from "./memoryStore";
import { getReviewRequestById } from "./repositories";
import { centsToLamports, sendSolPayout } from "../solana/transfers.js";
import { parsePublicKey, solanaPayoutsConfigured } from "../solana/config.js";
import {
  PLATFORM_FEE_BPS,
  computeBountyFeeSplit,
  distributeEscrowCents,
  rankReviewsForBounty,
  scoreReview,
} from "../rmv/bountyScoring.js";

export {
  PLATFORM_FEE_BPS,
  computeBountyFeeSplit,
  distributeEscrowCents,
  rankReviewsForBounty,
  scoreReview,
};

export async function getLatestBountyForRequest(reviewRequestId, creatorUserId = null) {
  if (hasDatabase()) {
    const res = creatorUserId
      ? await sql(
          "select * from rmv_bounties where review_request_id = $1 and creator_user_id = $2 order by created_at desc limit 1",
          [reviewRequestId, creatorUserId],
        )
      : await sql(
          "select * from rmv_bounties where review_request_id = $1 order by created_at desc limit 1",
          [reviewRequestId],
        );
    return res.rows[0] || null;
  }
  const list = getStore().bounties.filter(
    (x) =>
      x.review_request_id === reviewRequestId &&
      (!creatorUserId || x.creator_user_id === creatorUserId),
  );
  return list.length ? list[list.length - 1] : null;
}

export async function isTxRefUsed(txRef) {
  const clean = String(txRef || "").trim();
  if (!clean) return false;
  if (hasDatabase()) {
    const res = await sql("select id from rmv_escrow_intents where tx_ref = $1 limit 1", [clean]);
    return res.rows.length > 0;
  }
  return getStore().escrowIntents.some((x) => x.tx_ref === clean);
}

async function executeSolanaPayouts(items) {
  if (!solanaPayoutsConfigured()) {
    return { configured: false, transfers: [] };
  }
  const transfers = [];
  for (const item of items) {
    if (!item.wallet || !parsePublicKey(item.wallet)) {
      const errMsg = "No valid Solana payout wallet configured";
      if (hasDatabase()) {
        await sql("update rmv_payout_items set status = 'failed', external_ref = $2 where id = $1", [
          item.itemId,
          errMsg.slice(0, 200),
        ]);
      } else {
        const memItem = getStore().payoutItems.find((p) => p.id === item.itemId);
        if (memItem) {
          memItem.status = "failed";
          memItem.external_ref = errMsg;
        }
      }
      transfers.push({ itemId: item.itemId, ok: false, error: errMsg });
      continue;
    }

    const lamports = centsToLamports(item.amountCents);
    const sent = await sendSolPayout({
      toWallet: item.wallet,
      lamports,
      memo: `rmv:${item.itemId}`,
    });

    if (sent.ok) {
      if (hasDatabase()) {
        await sql("update rmv_payout_items set external_ref = $2, status = 'paid' where id = $1", [
          item.itemId,
          sent.signature,
        ]);
      } else {
        const memItem = getStore().payoutItems.find((p) => p.id === item.itemId);
        if (memItem) {
          memItem.status = "paid";
          memItem.external_ref = sent.signature;
        }
      }
    } else {
      if (hasDatabase()) {
        await sql("update rmv_payout_items set status = 'failed', external_ref = $2 where id = $1", [
          item.itemId,
          String(sent.error || "transfer_failed").slice(0, 200),
        ]);
      } else {
        const memItem = getStore().payoutItems.find((p) => p.id === item.itemId);
        if (memItem) {
          memItem.status = "failed";
          memItem.external_ref = String(sent.error || "transfer_failed").slice(0, 200);
        }
      }
    }
    transfers.push({ itemId: item.itemId, ...sent });
  }
  return { configured: true, transfers };
}

function sanitizeRail(rail) {
  const r = String(rail || "").toLowerCase();
  if (r === "solana_usdc") return "solana_usdc";
  if (r === "evm_usdc") return "evm_usdc";
  if (r === "solana_privy") return "solana_privy";
  return "solana_privy";
}

export async function getKycStatus(userId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_kyc_verifications where user_id = $1 limit 1", [userId]);
    return (
      res.rows[0] || {
        user_id: userId,
        provider: process.env.KYC_PROVIDER || "mock",
        status: "not_started",
      }
    );
  }
  const row = getStore().kycVerifications.find((x) => x.userId === userId);
  return row || { user_id: userId, provider: process.env.KYC_PROVIDER || "mock", status: "not_started" };
}

export async function startKyc({ userId }) {
  const provider = process.env.KYC_PROVIDER || "mock";
  const externalRef = createId("kyc");
  const providerUrl =
    process.env.KYC_PROVIDER_URL || `https://example-kyc.local/session/${encodeURIComponent(externalRef)}`;

  // Never default to auto-approve in production unless explicitly enabled via env
  const defaultAuto = process.env.NODE_ENV === "production" ? "false" : "true";
  const autoApprove =
    String(process.env.KYC_AUTO_APPROVE ?? defaultAuto).toLowerCase() === "true" &&
    provider === "mock";
  const status = autoApprove ? "approved" : "pending";

  if (hasDatabase()) {
    await sql(
      `insert into rmv_kyc_verifications (user_id, provider, status, external_ref, details, updated_at)
       values ($1,$2,$3,$4,$5::jsonb, now())
       on conflict (user_id) do update set provider = excluded.provider, status = excluded.status, external_ref = excluded.external_ref, details = excluded.details, updated_at = now()`,
      [userId, provider, status, externalRef, JSON.stringify({ providerUrl })],
    );
  } else {
    const db = getStore();
    const row = { userId, provider, status, external_ref: externalRef, details: { providerUrl } };
    const ex = db.kycVerifications.find((x) => x.userId === userId);
    if (ex) Object.assign(ex, row);
    else db.kycVerifications.push(row);
  }
  return { provider, status, externalRef, providerUrl };
}

export async function addPayoutAccount({ userId, rail, handle, isDefault = false }) {
  const payoutRail = sanitizeRail(rail);
  const acct = String(handle || "").trim();
  if (!acct) return { ok: false, error: "Payout wallet address is required" };
  if (payoutRail === "solana_privy" && !parsePublicKey(acct)) {
    return { ok: false, error: "Invalid Solana wallet address" };
  }
  const id = createId("pay");
  if (hasDatabase()) {
    if (isDefault) {
      await sql("update rmv_payout_accounts set is_default = false where user_id = $1", [userId]);
    }
    await sql(
      `insert into rmv_payout_accounts (id, user_id, rail, handle, is_default, status)
       values ($1,$2,$3,$4,$5,'active')`,
      [id, userId, payoutRail, acct.slice(0, 128), Boolean(isDefault)],
    );
    const res = await sql("select * from rmv_payout_accounts where id = $1 limit 1", [id]);
    return { ok: true, account: res.rows[0] };
  }
  const db = getStore();
  if (isDefault) {
    for (const a of db.payoutAccounts.filter((x) => x.userId === userId)) a.is_default = false;
  }
  const row = {
    id,
    userId,
    user_id: userId,
    rail: payoutRail,
    handle: acct.slice(0, 128),
    is_default: Boolean(isDefault),
    status: "active",
    created_at: new Date().toISOString(),
  };
  db.payoutAccounts.push(row);
  return { ok: true, account: row };
}

export async function listPayoutAccounts(userId) {
  if (hasDatabase()) {
    const res = await sql(
      "select * from rmv_payout_accounts where user_id = $1 and status = 'active' order by is_default desc, created_at desc",
      [userId],
    );
    return res.rows;
  }
  return getStore()
    .payoutAccounts.filter((x) => x.userId === userId && x.status === "active")
    .sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

export async function listWalletLedger(userId, limit = 100) {
  const n = Math.max(1, Math.min(500, Number(limit) || 100));
  if (hasDatabase()) {
    const res = await sql(
      "select * from rmv_wallet_ledger where user_id = $1 order by created_at desc limit $2",
      [userId, n],
    );
    return res.rows;
  }
  return getStore().walletLedger.filter((x) => x.userId === userId).slice(-n).reverse();
}

export async function fundBountyEscrow({
  creatorUserId,
  reviewRequestId,
  rail = "solana_privy",
  txRef = "",
  metadata = {},
}) {
  const request = await getReviewRequestById(reviewRequestId);
  if (!request || (request.user_id || request.userId) !== creatorUserId) {
    return { ok: false, error: "Review request not found" };
  }
  const cleanTxRef = String(txRef || "").trim();
  const payoutRail = sanitizeRail(rail);
  const chainName = payoutRail === "evm_usdc" ? "evm" : "solana";

  if (hasDatabase()) {
    try {
      return await withTransaction(async (txSql) => {
        if (cleanTxRef) {
          const dup = await txSql(
            "select id from rmv_escrow_intents where tx_ref = $1 limit 1",
            [cleanTxRef],
          );
          if (dup.rows.length > 0) {
            return { ok: false, error: "Transaction signature has already been used to fund an escrow" };
          }
        }
        const bRes = await txSql(
          `select * from rmv_bounties
           where review_request_id = $1 and creator_user_id = $2
           order by created_at desc limit 1 for update`,
          [reviewRequestId, creatorUserId],
        );
        const bounty = bRes.rows[0];
        if (!bounty) return { ok: false, error: "Create a bounty first" };
        if (bounty.status !== "listed") {
          return { ok: false, error: "Bounty is already funded or settled" };
        }
        const escrowId = createId("esc");
        await txSql(
          `insert into rmv_escrow_intents (id, bounty_id, creator_user_id, rail, amount_cents, status, chain, tx_ref, metadata)
           values ($1,$2,$3,$4,$5,'funded',$6,$7,$8::jsonb)`,
          [
            escrowId,
            bounty.id,
            creatorUserId,
            payoutRail,
            bounty.amount_cents,
            chainName,
            cleanTxRef,
            JSON.stringify(metadata || {}),
          ],
        );
        const ledgerId = createId("led");
        await txSql(
          `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
           values ($1,$2,'bounty_fund',$3,$4,'debit','posted',$5::jsonb)`,
          [
            ledgerId,
            creatorUserId,
            escrowId,
            bounty.amount_cents,
            JSON.stringify({ reviewRequestId, rail: payoutRail, txRef: cleanTxRef }),
          ],
        );
        await txSql("update rmv_bounties set status = 'funded' where id = $1", [bounty.id]);
        return { ok: true, bountyId: bounty.id, escrowIntentId: escrowId, amountCents: bounty.amount_cents };
      });
    } catch (err) {
      if (err?.code === "23505") {
        return { ok: false, error: "Transaction signature has already been used" };
      }
      throw err;
    }
  }

  const db = getStore();
  if (cleanTxRef && db.escrowIntents.some((x) => x.tx_ref === cleanTxRef)) {
    return { ok: false, error: "Transaction signature has already been used to fund an escrow" };
  }
  const bounty = [...db.bounties]
    .reverse()
    .find((x) => x.review_request_id === reviewRequestId && x.creator_user_id === creatorUserId);
  if (!bounty) return { ok: false, error: "Create a bounty first" };
  if (bounty.status !== "listed") return { ok: false, error: "Bounty is already funded or settled" };
  const escrowId = createId("esc");
  db.escrowIntents.push({
    id: escrowId,
    bounty_id: bounty.id,
    creator_user_id: creatorUserId,
    rail: payoutRail,
    amount_cents: bounty.amount_cents,
    status: "funded",
    chain: chainName,
    tx_ref: cleanTxRef,
    metadata,
  });
  db.walletLedger.push({
    id: createId("led"),
    userId: creatorUserId,
    user_id: creatorUserId,
    ref_type: "bounty_fund",
    ref_id: escrowId,
    amount_cents: bounty.amount_cents,
    direction: "debit",
    status: "posted",
    metadata: { reviewRequestId, rail: payoutRail, txRef: cleanTxRef },
    created_at: new Date().toISOString(),
  });
  bounty.status = "funded";
  return { ok: true, bountyId: bounty.id, escrowIntentId: escrowId, amountCents: bounty.amount_cents };
}

export async function saveCreatorReviewRanking({
  creatorUserId,
  reviewRequestId,
  orderedReviewIds = [],
}) {
  const request = await getReviewRequestById(reviewRequestId);
  if (!request || (request.user_id || request.userId) !== creatorUserId) {
    return { ok: false, error: "Review request not found" };
  }
  const cleanIds = [];
  const seen = new Set();
  for (const raw of Array.isArray(orderedReviewIds) ? orderedReviewIds : []) {
    const id = String(raw || "").trim();
    if (id && !seen.has(id)) {
      seen.add(id);
      cleanIds.push(id);
    }
  }
  if (!cleanIds.length) {
    return { ok: false, error: "Provide at least one review ID to rank" };
  }

  const latestBounty = await getLatestBountyForRequest(reviewRequestId, creatorUserId);
  if (latestBounty && (latestBounty.status === "settled" || latestBounty.status === "settling")) {
    return { ok: false, error: "Cannot re-rank reviews after the campaign has settled" };
  }

  if (hasDatabase()) {
    return withTransaction(async (txSql) => {
      const existing = await txSql(
        "select id from rmv_reviews where request_id = $1",
        [reviewRequestId],
      );
      const validSet = new Set(existing.rows.map((r) => r.id));
      const filtered = cleanIds.filter((id) => validSet.has(id));
      if (!filtered.length) {
        return { ok: false, error: "No matching reviews found for this campaign" };
      }
      await txSql("update rmv_reviews set creator_rank = null where request_id = $1", [
        reviewRequestId,
      ]);
      for (let i = 0; i < filtered.length; i += 1) {
        await txSql(
          "update rmv_reviews set creator_rank = $1 where id = $2 and request_id = $3",
          [i + 1, filtered[i], reviewRequestId],
        );
      }
      return { ok: true, orderedReviewIds: filtered };
    });
  }

  const db = getStore();
  const matching = db.reviews.filter((r) => r.requestId === reviewRequestId);
  const validSet = new Set(matching.map((r) => r.id));
  const filtered = cleanIds.filter((id) => validSet.has(id));
  if (!filtered.length) {
    return { ok: false, error: "No matching reviews found for this campaign" };
  }
  for (const r of matching) {
    r.creator_rank = null;
    r.creatorRank = null;
  }
  filtered.forEach((id, idx) => {
    const row = matching.find((r) => r.id === id);
    if (row) {
      row.creator_rank = idx + 1;
      row.creatorRank = idx + 1;
    }
  });
  return { ok: true, orderedReviewIds: filtered };
}

export async function settleBounty({
  creatorUserId,
  reviewRequestId,
  orderedReviewIds = null,
}) {
  const request = await getReviewRequestById(reviewRequestId);
  if (!request || (request.user_id || request.userId) !== creatorUserId) {
    return { ok: false, error: "Review request not found" };
  }

  if (hasDatabase()) {
    // Phase 1: Atomically lock & claim the funded bounty inside a transaction
    const prep = await withTransaction(async (txSql) => {
      const bRes = await txSql(
        `select * from rmv_bounties
         where review_request_id = $1 and creator_user_id = $2
         order by created_at desc limit 1 for update`,
        [reviewRequestId, creatorUserId],
      );
      const bounty = bRes.rows[0];
      if (!bounty) return { ok: false, error: "Bounty not found" };
      if (bounty.status === "settled" || bounty.status === "settling") {
        return { ok: false, error: "Bounty is already settling or settled" };
      }
      if (bounty.status !== "funded") {
        return { ok: false, error: "Fund escrow before settling" };
      }

      const escRes = await txSql(
        "select * from rmv_escrow_intents where bounty_id = $1 and status = 'funded' order by created_at desc limit 1 for update",
        [bounty.id],
      );
      const escrow = escRes.rows[0];
      if (!escrow) return { ok: false, error: "Fund escrow before settling" };

      const rRes = await txSql(
        `select r.*, p.credibility_score
         from rmv_reviews r
         left join rmv_reviewer_profiles p on p.user_id = r.reviewer_user_id
         where r.request_id = $1`,
        [reviewRequestId],
      );
      if (!rRes.rows.length) return { ok: false, error: "No reviews to settle" };

      // Persist final creator re-ranking if supplied when clicking Finish Campaign
      if (Array.isArray(orderedReviewIds) && orderedReviewIds.length > 0) {
        const validIds = new Set(rRes.rows.map((r) => r.id));
        const filtered = [...new Set(orderedReviewIds.map((x) => String(x || "").trim()))].filter(
          (id) => validIds.has(id),
        );
        if (filtered.length > 0) {
          await txSql("update rmv_reviews set creator_rank = null where request_id = $1", [
            reviewRequestId,
          ]);
          for (let i = 0; i < filtered.length; i += 1) {
            await txSql(
              "update rmv_reviews set creator_rank = $1 where id = $2 and request_id = $3",
              [i + 1, filtered[i], reviewRequestId],
            );
          }
        }
      }

      const ranked = rankReviewsForBounty(rRes.rows, orderedReviewIds);

      const feeBps = Number(bounty.platform_fee_bps ?? PLATFORM_FEE_BPS);
      const { feeCents, netPoolCents } = computeBountyFeeSplit(escrow.amount_cents, feeBps);

      const maxWinnersByPct = Math.max(
        1,
        Math.floor((ranked.length * Number(bounty.min_top_percentile || 10)) / 100),
      );
      const maxWinnersByAmount = Math.min(maxWinnersByPct, netPoolCents);
      if (maxWinnersByAmount < 1) {
        return { ok: false, error: "Escrow amount too small to settle" };
      }

      const selected = ranked.slice(0, maxWinnersByAmount);
      const splitMode = bounty.split_mode || "equal";
      const shares = distributeEscrowCents(netPoolCents, selected.length, splitMode);
      const totalCents = shares.reduce((a, b) => a + b, 0);

      // Atomically mark settling before releasing lock
      const claim = await txSql(
        "update rmv_bounties set status = 'settling' where id = $1 and status = 'funded' returning id",
        [bounty.id],
      );
      if (!claim.rows.length) {
        return { ok: false, error: "Bounty already claimed for settlement" };
      }

      const batchId = createId("bat");
      await txSql(
        `insert into rmv_payout_batches (id, bounty_id, escrow_intent_id, creator_user_id, total_cents, platform_fee_cents, winner_count, status, chain)
         values ($1,$2,$3,$4,$5,$6,$7,'processing',$8)`,
        [
          batchId,
          bounty.id,
          escrow.id,
          creatorUserId,
          totalCents,
          feeCents,
          selected.length,
          escrow.chain || "solana",
        ],
      );
      if (feeCents > 0) {
        await txSql(
          `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
           values ($1,$2,'platform_fee',$3,$4,'fee','posted',$5::jsonb)`,
          [
            createId("led"),
            creatorUserId,
            batchId,
            feeCents,
            JSON.stringify({ batchId, reviewRequestId, feeBps }),
          ],
        );
      }

      const liveSolana = solanaPayoutsConfigured();
      const payoutItems = [];
      for (let i = 0; i < selected.length; i += 1) {
        const row = selected[i];
        const shareCents = shares[i];
        const acctRes = await txSql(
          "select * from rmv_payout_accounts where user_id = $1 and status = 'active' order by is_default desc, created_at desc limit 1",
          [row.reviewer_user_id],
        );
        const acct = acctRes.rows[0] || null;
        const itemId = createId("pit");
        const initialStatus = liveSolana ? "pending" : "paid";
        const initialRef = liveSolana ? "" : `ledger-${itemId}`;

        await txSql(
          `insert into rmv_payout_items (id, batch_id, review_id, reviewer_user_id, payout_account_id, payout_rail, amount_cents, status, external_ref)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            itemId,
            batchId,
            row.id,
            row.reviewer_user_id,
            acct?.id || null,
            acct?.rail || escrow.rail || "solana_privy",
            shareCents,
            initialStatus,
            initialRef,
          ],
        );
        await txSql(
          `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
           values ($1,$2,'bounty_payout',$3,$4,'credit',$5,$6::jsonb)`,
          [
            createId("led"),
            row.reviewer_user_id,
            itemId,
            shareCents,
            liveSolana ? "pending" : "posted",
            JSON.stringify({ batchId, reviewRequestId }),
          ],
        );
        payoutItems.push({
          itemId,
          reviewerUserId: row.reviewer_user_id,
          amountCents: shareCents,
          rail: acct?.rail || escrow.rail,
          wallet: acct?.handle || "",
        });
      }

      return {
        ok: true,
        bountyId: bounty.id,
        escrowId: escrow.id,
        batchId,
        winnerCount: selected.length,
        perWinnerCents: shares[0] || 0,
        platformFeeBps: feeBps,
        platformFeeCents: feeCents,
        netPayoutCents: totalCents,
        payoutItems,
      };
    });

    if (!prep.ok) return prep;

    // Phase 2: Execute on-chain Solana payouts outside transaction, then finalize statuses
    const chainPayouts = await executeSolanaPayouts(prep.payoutItems);
    const anyFailed = chainPayouts.configured && chainPayouts.transfers.some((t) => !t.ok);
    const finalBatchStatus = anyFailed ? "partial_failed" : "completed";
    const finalBountyStatus = anyFailed ? "settlement_partial" : "settled";

    await sql("update rmv_payout_batches set status = $2 where id = $1", [
      prep.batchId,
      finalBatchStatus,
    ]);
    await sql("update rmv_bounties set status = $2 where id = $1", [
      prep.bountyId,
      finalBountyStatus,
    ]);
    await sql("update rmv_escrow_intents set status = $2 where id = $1", [
      prep.escrowId,
      finalBountyStatus,
    ]);
    if (!anyFailed) {
      await sql("update rmv_review_requests set status = 'closed' where id = $1", [
        reviewRequestId,
      ]);
    }

    if (chainPayouts.configured) {
      for (const t of chainPayouts.transfers) {
        await sql(
          "update rmv_wallet_ledger set status = $2 where ref_type = 'bounty_payout' and ref_id = $1",
          [t.itemId, t.ok ? "posted" : "failed"],
        );
      }
    }

    return {
      ok: true,
      batchId: prep.batchId,
      winnerCount: prep.winnerCount,
      perWinnerCents: prep.perWinnerCents,
      platformFeeBps: prep.platformFeeBps,
      platformFeeCents: prep.platformFeeCents,
      netPayoutCents: prep.netPayoutCents,
      payouts: prep.payoutItems,
      chainPayouts,
    };
  }

  // Memory-store fallback
  const db = getStore();
  const bounty = [...db.bounties]
    .reverse()
    .find((x) => x.review_request_id === reviewRequestId && x.creator_user_id === creatorUserId);
  if (!bounty) return { ok: false, error: "Bounty not found" };
  if (bounty.status === "settled" || bounty.status === "settling") {
    return { ok: false, error: "Bounty already settled" };
  }
  const escrow = [...db.escrowIntents]
    .reverse()
    .find((x) => x.bounty_id === bounty.id && x.status === "funded");
  if (!escrow) return { ok: false, error: "Fund escrow before settling" };
  const reviewRows = db.reviews.filter((r) => r.requestId === reviewRequestId);
  if (!reviewRows.length) return { ok: false, error: "No reviews to settle" };

  if (Array.isArray(orderedReviewIds) && orderedReviewIds.length > 0) {
    const validIds = new Set(reviewRows.map((r) => r.id));
    const filtered = [...new Set(orderedReviewIds.map((x) => String(x || "").trim()))].filter((id) =>
      validIds.has(id),
    );
    if (filtered.length > 0) {
      for (const r of reviewRows) {
        r.creator_rank = null;
        r.creatorRank = null;
      }
      filtered.forEach((id, idx) => {
        const row = reviewRows.find((r) => r.id === id);
        if (row) {
          row.creator_rank = idx + 1;
          row.creatorRank = idx + 1;
        }
      });
    }
  }

  const ranked = rankReviewsForBounty(
    reviewRows.map((r) => {
      const p = db.reviewerProfiles.find((x) => x.userId === r.reviewerUserId);
      return { ...r, credibility_score: p?.credibilityScore || 0 };
    }),
    orderedReviewIds,
  );

  const feeBps = Number(bounty.platform_fee_bps ?? PLATFORM_FEE_BPS);
  const { feeCents, netPoolCents } = computeBountyFeeSplit(escrow.amount_cents, feeBps);

  const maxWinners = Math.min(
    Math.max(1, Math.floor((ranked.length * Number(bounty.min_top_percentile || 10)) / 100)),
    netPoolCents,
  );
  if (maxWinners < 1) return { ok: false, error: "Escrow amount too small to settle" };
  const selected = ranked.slice(0, maxWinners);
  const splitMode = bounty.split_mode || "equal";
  const shares = distributeEscrowCents(netPoolCents, selected.length, splitMode);
  const totalCents = shares.reduce((a, b) => a + b, 0);

  bounty.status = "settling";
  const batchId = createId("bat");
  const liveSolana = solanaPayoutsConfigured();
  const batchRecord = {
    id: batchId,
    bounty_id: bounty.id,
    escrow_intent_id: escrow.id,
    creator_user_id: creatorUserId,
    total_cents: totalCents,
    platform_fee_cents: feeCents,
    winner_count: selected.length,
    status: "processing",
    chain: escrow.chain || "solana",
    created_at: new Date().toISOString(),
  };
  db.payoutBatches.push(batchRecord);
  if (feeCents > 0) {
    db.walletLedger.push({
      id: createId("led"),
      userId: creatorUserId,
      user_id: creatorUserId,
      ref_type: "platform_fee",
      ref_id: batchId,
      amount_cents: feeCents,
      direction: "fee",
      status: "posted",
      metadata: { batchId, reviewRequestId, feeBps },
      created_at: new Date().toISOString(),
    });
  }

  const payouts = [];
  for (let i = 0; i < selected.length; i += 1) {
    const row = selected[i];
    const shareCents = shares[i];
    const acct = db.payoutAccounts
      .filter((x) => x.userId === row.reviewerUserId && x.status === "active")
      .sort((a, b) => Number(b.is_default) - Number(a.is_default))[0];
    const itemId = createId("pit");
    db.payoutItems.push({
      id: itemId,
      batch_id: batchId,
      review_id: row.id,
      reviewer_user_id: row.reviewerUserId,
      payout_account_id: acct?.id || null,
      payout_rail: acct?.rail || escrow.rail,
      amount_cents: shareCents,
      status: liveSolana ? "pending" : "paid",
      external_ref: liveSolana ? "" : `ledger-${itemId}`,
      created_at: new Date().toISOString(),
    });
    db.walletLedger.push({
      id: createId("led"),
      userId: row.reviewerUserId,
      user_id: row.reviewerUserId,
      ref_type: "bounty_payout",
      ref_id: itemId,
      amount_cents: shareCents,
      direction: "credit",
      status: liveSolana ? "pending" : "posted",
      metadata: { batchId, reviewRequestId },
      created_at: new Date().toISOString(),
    });
    payouts.push({
      itemId,
      reviewerUserId: row.reviewerUserId,
      amountCents: shareCents,
      rail: acct?.rail || escrow.rail,
      wallet: acct?.handle || "",
    });
  }

  const chainPayouts = await executeSolanaPayouts(payouts);
  const anyFailed = chainPayouts.configured && chainPayouts.transfers.some((t) => !t.ok);
  batchRecord.status = anyFailed ? "partial_failed" : "completed";
  bounty.status = anyFailed ? "settlement_partial" : "settled";
  escrow.status = bounty.status;
  if (!anyFailed) {
    const reqRow = db.reviewRequests.find((r) => r.id === reviewRequestId);
    if (reqRow) reqRow.status = "closed";
  }
  return {
    ok: true,
    batchId,
    winnerCount: selected.length,
    perWinnerCents: shares[0] || 0,
    platformFeeBps: feeBps,
    platformFeeCents: feeCents,
    netPayoutCents: totalCents,
    payouts,
    chainPayouts,
  };
}
