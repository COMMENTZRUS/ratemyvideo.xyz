import { hasDatabase, sql } from "./client";
import { createId, getStore } from "./memoryStore";
import { getReviewRequestById } from "./repositories";
import { centsToLamports, sendSolPayout } from "../solana/transfers.js";
import { solanaPayoutsConfigured } from "../solana/config.js";

function parseScores(val) {
  if (val && typeof val === "object") return val;
  if (typeof val === "string") {
    try {
      return JSON.parse(val);
    } catch {
      return {};
    }
  }
  return {};
}

function scoreReview(row, credibilityScore = 0) {
  const s = parseScores(row.scores);
  const dims = ["hook", "pacing", "clarity", "emotion", "conversion"];
  const structured = dims.reduce((acc, d) => acc + (Number(s[d]) || 0), 0) / (dims.length * 5);
  const depth = Math.min(1, String(row.body || "").trim().length / 400);
  const cred = Math.min(1, Math.max(0, Number(credibilityScore || 0) / 100));
  return structured * 0.65 + depth * 0.2 + cred * 0.15;
}

async function executeSolanaPayouts(items) {
  if (!solanaPayoutsConfigured()) {
    return { configured: false, transfers: [] };
  }
  const transfers = [];
  for (const item of items) {
    if (!item.wallet) {
      transfers.push({ itemId: item.itemId, ok: false, error: "No payout wallet" });
      continue;
    }
    const lamports = centsToLamports(item.amountCents);
    const sent = await sendSolPayout({ toWallet: item.wallet, lamports, memo: `rmv:${item.itemId}` });
    if (sent.ok && hasDatabase()) {
      await sql("update rmv_payout_items set external_ref = $2, status = 'paid' where id = $1", [
        item.itemId,
        sent.signature,
      ]);
    }
    transfers.push({ itemId: item.itemId, ...sent });
  }
  return { configured: true, transfers };
}

function sanitizeRail(rail) {
  const r = String(rail || "").toLowerCase();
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
  const autoApprove = String(process.env.KYC_AUTO_APPROVE || "true").toLowerCase() === "true";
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
  if (!acct) return { ok: false, error: "Payout handle is required" };
  const id = createId("pay");
  if (hasDatabase()) {
    if (isDefault) {
      await sql("update rmv_payout_accounts set is_default = false where user_id = $1", [userId]);
    }
    await sql(
      `insert into rmv_payout_accounts (id, user_id, rail, handle, is_default, status)
       values ($1,$2,$3,$4,$5,'active')`,
      [id, userId, payoutRail, acct.slice(0, 500), Boolean(isDefault)],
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
    handle: acct.slice(0, 500),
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
  const payoutRail = sanitizeRail(rail);
  if (hasDatabase()) {
    const bRes = await sql(
      "select * from rmv_bounties where review_request_id = $1 and creator_user_id = $2 order by created_at desc limit 1",
      [reviewRequestId, creatorUserId],
    );
    const bounty = bRes.rows[0];
    if (!bounty) return { ok: false, error: "Create a bounty first" };
    if (bounty.status === "funded" || bounty.status === "settled") {
      return { ok: false, error: "Bounty is already funded/settled" };
    }
    const escrowId = createId("esc");
    await sql(
      `insert into rmv_escrow_intents (id, bounty_id, creator_user_id, rail, amount_cents, status, chain, tx_ref, metadata)
       values ($1,$2,$3,$4,$5,'funded','solana',$6,$7::jsonb)`,
      [escrowId, bounty.id, creatorUserId, payoutRail, bounty.amount_cents, String(txRef || ""), JSON.stringify(metadata || {})],
    );
    const ledgerId = createId("led");
    await sql(
      `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
       values ($1,$2,'bounty_fund',$3,$4,'debit','posted',$5::jsonb)`,
      [ledgerId, creatorUserId, escrowId, bounty.amount_cents, JSON.stringify({ reviewRequestId, rail: payoutRail })],
    );
    await sql("update rmv_bounties set status = 'funded' where id = $1", [bounty.id]);
    return { ok: true, bountyId: bounty.id, escrowIntentId: escrowId, amountCents: bounty.amount_cents };
  }
  const db = getStore();
  const bounty = [...db.bounties].reverse().find((x) => x.review_request_id === reviewRequestId);
  if (!bounty) return { ok: false, error: "Create a bounty first" };
  if (bounty.status === "funded" || bounty.status === "settled") return { ok: false, error: "Already funded/settled" };
  const escrowId = createId("esc");
  db.escrowIntents.push({
    id: escrowId,
    bounty_id: bounty.id,
    creator_user_id: creatorUserId,
    rail: payoutRail,
    amount_cents: bounty.amount_cents,
    status: "funded",
    chain: "solana",
    tx_ref: String(txRef || ""),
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
    metadata: { reviewRequestId, rail: payoutRail },
    created_at: new Date().toISOString(),
  });
  bounty.status = "funded";
  return { ok: true, bountyId: bounty.id, escrowIntentId: escrowId, amountCents: bounty.amount_cents };
}

export async function settleBounty({ creatorUserId, reviewRequestId }) {
  const request = await getReviewRequestById(reviewRequestId);
  if (!request || (request.user_id || request.userId) !== creatorUserId) {
    return { ok: false, error: "Review request not found" };
  }

  if (hasDatabase()) {
    const bRes = await sql(
      "select * from rmv_bounties where review_request_id = $1 and creator_user_id = $2 order by created_at desc limit 1",
      [reviewRequestId, creatorUserId],
    );
    const bounty = bRes.rows[0];
    if (!bounty) return { ok: false, error: "Bounty not found" };
    if (bounty.status === "settled") return { ok: false, error: "Bounty already settled" };
    const escRes = await sql(
      "select * from rmv_escrow_intents where bounty_id = $1 and status = 'funded' order by created_at desc limit 1",
      [bounty.id],
    );
    const escrow = escRes.rows[0];
    if (!escrow) return { ok: false, error: "Fund escrow before settling" };

    const rRes = await sql(
      `select r.*, p.credibility_score
       from rmv_reviews r
       left join rmv_reviewer_profiles p on p.user_id = r.reviewer_user_id
       where r.request_id = $1`,
      [reviewRequestId],
    );
    if (!rRes.rows.length) return { ok: false, error: "No reviews to settle" };
    const ranked = rRes.rows
      .map((r) => ({ ...r, ranking_score: scoreReview(r, r.credibility_score) }))
      .sort((a, b) => b.ranking_score - a.ranking_score);
    const winners = Math.max(1, Math.floor((ranked.length * Number(bounty.min_top_percentile || 10)) / 100));
    const selected = ranked.slice(0, winners);
    const perWinner = Math.max(1, Math.floor(Number(escrow.amount_cents || 0) / selected.length));
    const batchId = createId("bat");
    await sql(
      `insert into rmv_payout_batches (id, bounty_id, escrow_intent_id, creator_user_id, total_cents, winner_count, status, chain)
       values ($1,$2,$3,$4,$5,$6,'completed','solana')`,
      [batchId, bounty.id, escrow.id, creatorUserId, perWinner * selected.length, selected.length],
    );
    const payoutItems = [];
    for (const row of selected) {
      const acctRes = await sql(
        "select * from rmv_payout_accounts where user_id = $1 and status = 'active' order by is_default desc, created_at desc limit 1",
        [row.reviewer_user_id],
      );
      const acct = acctRes.rows[0] || null;
      const itemId = createId("pit");
      const externalRef = solanaPayoutsConfigured() && acct?.handle ? "pending" : `sim-${itemId}`;
      await sql(
        `insert into rmv_payout_items (id, batch_id, review_id, reviewer_user_id, payout_account_id, payout_rail, amount_cents, status, external_ref)
         values ($1,$2,$3,$4,$5,$6,$7,'paid',$8)`,
        [
          itemId,
          batchId,
          row.id,
          row.reviewer_user_id,
          acct?.id || null,
          acct?.rail || escrow.rail || "solana_privy",
          perWinner,
          externalRef,
        ],
      );
      await sql(
        `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
         values ($1,$2,'bounty_payout',$3,$4,'credit','posted',$5::jsonb)`,
        [createId("led"), row.reviewer_user_id, itemId, perWinner, JSON.stringify({ batchId, reviewRequestId })],
      );
      payoutItems.push({
        itemId,
        reviewerUserId: row.reviewer_user_id,
        amountCents: perWinner,
        rail: acct?.rail || escrow.rail,
        wallet: acct?.handle || "",
      });
    }
    await sql("update rmv_bounties set status = 'settled' where id = $1", [bounty.id]);
    await sql("update rmv_escrow_intents set status = 'settled' where id = $1", [escrow.id]);
    const chainPayouts = await executeSolanaPayouts(payoutItems);
    return { ok: true, batchId, winnerCount: selected.length, perWinnerCents: perWinner, payouts: payoutItems, chainPayouts };
  }

  const db = getStore();
  const bounty = [...db.bounties].reverse().find((x) => x.review_request_id === reviewRequestId);
  if (!bounty) return { ok: false, error: "Bounty not found" };
  if (bounty.status === "settled") return { ok: false, error: "Bounty already settled" };
  const escrow = [...db.escrowIntents].reverse().find((x) => x.bounty_id === bounty.id && x.status === "funded");
  if (!escrow) return { ok: false, error: "Fund escrow before settling" };
  const reviewRows = db.reviews.filter((r) => r.requestId === reviewRequestId);
  if (!reviewRows.length) return { ok: false, error: "No reviews to settle" };
  const ranked = reviewRows
    .map((r) => {
      const p = db.reviewerProfiles.find((x) => x.userId === r.reviewerUserId);
      return { ...r, ranking_score: scoreReview(r, p?.credibilityScore || 0) };
    })
    .sort((a, b) => b.ranking_score - a.ranking_score);
  const winners = Math.max(1, Math.floor((ranked.length * Number(bounty.min_top_percentile || 10)) / 100));
  const selected = ranked.slice(0, winners);
  const perWinner = Math.max(1, Math.floor(Number(escrow.amount_cents || 0) / selected.length));
  const batchId = createId("bat");
  db.payoutBatches.push({
    id: batchId,
    bounty_id: bounty.id,
    escrow_intent_id: escrow.id,
    creator_user_id: creatorUserId,
    total_cents: perWinner * selected.length,
    winner_count: selected.length,
    status: "completed",
    chain: "solana",
    created_at: new Date().toISOString(),
  });
  const payouts = [];
  for (const row of selected) {
    const acct = db.payoutAccounts.find((x) => x.userId === row.reviewerUserId && x.status === "active");
    const itemId = createId("pit");
    db.payoutItems.push({
      id: itemId,
      batch_id: batchId,
      review_id: row.id,
      reviewer_user_id: row.reviewerUserId,
      payout_account_id: acct?.id || null,
      payout_rail: acct?.rail || escrow.rail,
      amount_cents: perWinner,
      status: "paid",
      external_ref: `sim-${itemId}`,
      created_at: new Date().toISOString(),
    });
    db.walletLedger.push({
      id: createId("led"),
      userId: row.reviewerUserId,
      user_id: row.reviewerUserId,
      ref_type: "bounty_payout",
      ref_id: itemId,
      amount_cents: perWinner,
      direction: "credit",
      status: "posted",
      metadata: { batchId, reviewRequestId },
      created_at: new Date().toISOString(),
    });
    payouts.push({
      itemId,
      reviewerUserId: row.reviewerUserId,
      amountCents: perWinner,
      rail: acct?.rail || escrow.rail,
      wallet: acct?.handle || "",
    });
  }
  bounty.status = "settled";
  escrow.status = "settled";
  const chainPayouts = await executeSolanaPayouts(payouts);
  return { ok: true, batchId, winnerCount: selected.length, perWinnerCents: perWinner, payouts, chainPayouts };
}
