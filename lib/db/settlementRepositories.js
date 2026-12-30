import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { getReviewRequestById } from "./repositories.js";
import {
  centsToLamports,
  checkSolanaSignatureStatus,
  sendSolPayout,
  sendSolanaSplUsdcPayout,
} from "../solana/transfers.js";
import {
  getSolanaNetwork,
  parsePublicKey,
  solanaPayoutsConfigured,
} from "../solana/config.js";
import { isClaimableSolanaWallet, isValidEvmAddress } from "../revenue/splitter.js";
import { centsToMicroUsdc, normalizeTxRef } from "../usdc/escrow.js";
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

function isEvmTxRef(txRef, chainFamily = "") {
  const family = String(chainFamily || "").trim().toLowerCase();
  return family === "evm" || /^0x[0-9a-f]+$/i.test(String(txRef || "").trim());
}

function matchesTxRef(stored, normalizedTarget, evmMode) {
  const s = String(stored || "").trim();
  if (!s) return false;
  return evmMode ? s.toLowerCase() === normalizedTarget : s === normalizedTarget;
}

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

export async function isTxRefUsed(txRef, chainFamily = "") {
  const clean = normalizeTxRef(txRef, chainFamily);
  if (!clean) return false;
  const evmMode = isEvmTxRef(clean, chainFamily);
  if (hasDatabase()) {
    const [spentRes, escRes] = await Promise.all([
      evmMode
        ? sql("select tx_ref from rmv_spent_tx_refs where lower(tx_ref) = $1 limit 1", [clean])
        : sql("select tx_ref from rmv_spent_tx_refs where tx_ref = $1 limit 1", [clean]),
      evmMode
        ? sql("select id from rmv_escrow_intents where lower(tx_ref) = $1 limit 1", [clean])
        : sql("select id from rmv_escrow_intents where tx_ref = $1 limit 1", [clean]),
    ]);
    return spentRes.rows.length > 0 || escRes.rows.length > 0;
  }
  const db = getStore();
  const spentRefs = db.spentTxRefs || [];
  return (
    spentRefs.some((x) => matchesTxRef(typeof x === "string" ? x : x?.tx_ref, clean, evmMode)) ||
    db.escrowIntents.some((x) => matchesTxRef(x?.tx_ref, clean, evmMode))
  );
}

/**
 * True when `escrow_intents` already recorded `(bounty_id = bountyId AND lower(tx_ref) = lower(txRef))`.
 * Enables idempotent `200 OK` on `POST /bounty/fund` if the Helius webhook reconciled the tx first.
 */
export async function isTxRefRecordedForBounty(bountyId, txRef, chainFamily = "") {
  const cleanBountyId = String(bountyId || "").trim();
  const clean = normalizeTxRef(txRef, chainFamily);
  if (!cleanBountyId || !clean) return false;
  const lowerClean = clean.toLowerCase();
  if (hasDatabase()) {
    const res = await sql(
      "select id from rmv_escrow_intents where bounty_id = $1 and lower(tx_ref) = $2 limit 1",
      [cleanBountyId, lowerClean],
    );
    return res.rows.length > 0;
  }
  const db = getStore();
  return (db.escrowIntents || []).some(
    (x) =>
      x?.bounty_id === cleanBountyId &&
      String(x?.tx_ref || "").trim().toLowerCase() === lowerClean,
  );
}

async function resolveWinnerSolanaWalletTx(txSql, userId) {
  const acctRes = await txSql(
    `select id, rail, handle from rmv_payout_accounts
     where user_id = $1 and status = 'active'
     order by is_default desc, created_at desc
     limit 10`,
    [userId],
  );
  for (const row of acctRes.rows) {
    const addr = String(row.handle || "").trim();
    if (parsePublicKey(addr) && isClaimableSolanaWallet(addr)) {
      return { accountId: row.id, rail: row.rail, wallet: addr };
    }
  }

  const destRes = await txSql(
    "select address, chain_family from rmv_payout_destinations where user_id = $1 limit 1",
    [userId],
  );
  const dest = destRes.rows[0];
  if (dest?.address) {
    const destFamily = String(dest.chain_family || dest.chainFamily || "").toLowerCase();
    const addr = String(dest.address).trim();
    if (destFamily === "solana" && parsePublicKey(addr) && isClaimableSolanaWallet(addr)) {
      return { accountId: null, rail: null, wallet: addr };
    }
  }

  const userRes = await txSql("select wallet from rmv_users where id = $1 limit 1", [userId]);
  const userWallet = String(userRes.rows[0]?.wallet || "").trim();
  if (parsePublicKey(userWallet) && isClaimableSolanaWallet(userWallet)) {
    return { accountId: null, rail: null, wallet: userWallet };
  }

  const fallbackAcct = acctRes.rows[0] || null;
  return { accountId: fallbackAcct?.id || null, rail: fallbackAcct?.rail || null, wallet: "" };
}

function resolveWinnerSolanaWalletMem(db, userId) {
  const accts = (db.payoutAccounts || [])
    .filter((x) => (x.userId || x.user_id) === userId && x.status === "active")
    .sort((a, b) => Number(b.is_default) - Number(a.is_default));
  for (const acct of accts) {
    const addr = String(acct.handle || "").trim();
    if (parsePublicKey(addr) && isClaimableSolanaWallet(addr)) {
      return { accountId: acct.id, rail: acct.rail, wallet: addr };
    }
  }

  const dest = (db.payoutDestinations || []).find((d) => (d.userId || d.user_id) === userId);
  if (dest?.address) {
    const destFamily = String(dest.chain_family || dest.chainFamily || "").toLowerCase();
    const addr = String(dest.address).trim();
    if (destFamily === "solana" && parsePublicKey(addr) && isClaimableSolanaWallet(addr)) {
      return { accountId: null, rail: null, wallet: addr };
    }
  }

  const user = (db.users || []).find((u) => u.id === userId);
  const userWallet = String(user?.wallet || "").trim();
  if (parsePublicKey(userWallet) && isClaimableSolanaWallet(userWallet)) {
    return { accountId: null, rail: null, wallet: userWallet };
  }

  return { accountId: accts[0]?.id || null, rail: accts[0]?.rail || null, wallet: "" };
}

export const STALE_SETTLING_TIMEOUT_MS = 5 * 60_000; // 5 minutes
export const DEFAULT_SETTLE_CHUNK_SIZE = 8;

function resolveSettleChunkSize(override = null) {
  const raw = Number(override ?? process.env.RMV_SETTLE_BATCH_CHUNK ?? DEFAULT_SETTLE_CHUNK_SIZE);
  if (Number.isFinite(raw) && raw >= 1 && raw <= 50) return Math.floor(raw);
  return DEFAULT_SETTLE_CHUNK_SIZE;
}

/**
 * True when a bounty has been stuck in `settling` longer than `maxAgeMs` (default 5 min),
 * e.g. because a previous serverless Lambda was killed mid-payout.
 */
export function isStaleSettlingBounty(
  bounty,
  nowMs = Date.now(),
  maxAgeMs = STALE_SETTLING_TIMEOUT_MS,
) {
  if (!bounty || bounty.status !== "settling") return false;
  const startedRaw = bounty.settling_started_at || bounty.settlingStartedAt || bounty.created_at || bounty.createdAt;
  if (!startedRaw) return true;
  const startedMs = startedRaw instanceof Date ? startedRaw.getTime() : Date.parse(String(startedRaw));
  if (!Number.isFinite(startedMs)) return true;
  return nowMs - startedMs >= maxAgeMs;
}

/**
 * Transitions any bounties stuck in `settling` beyond `maxAgeMs` back to `settlement_partial`
 * so creators or background workers can safely finish unpaid winners without double-paying.
 */
export async function recoverStaleSettlingBounties({ maxAgeMs = STALE_SETTLING_TIMEOUT_MS } = {}) {
  const cutoffIso = new Date(Date.now() - Math.max(1_000, Number(maxAgeMs) || STALE_SETTLING_TIMEOUT_MS)).toISOString();
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_bounties
       set status = 'settlement_partial', settling_started_at = null, settlement_attempt_id = ''
       where status = 'settling'
         and coalesce(settling_started_at, created_at) <= $1::timestamptz
       returning id`,
      [cutoffIso],
    );
    const ids = res.rows.map((r) => r.id);
    if (ids.length > 0) {
      await sql(
        `update rmv_payout_batches
         set status = 'partial_failed', updated_at = now()
         where bounty_id = any($1::text[]) and status = 'processing'`,
        [ids],
      ).catch(() => {});
    }
    return { recoveredCount: ids.length, bountyIds: ids };
  }
  const db = getStore();
  const nowMs = Date.now();
  const recoveredIds = [];
  for (const b of db.bounties || []) {
    if (isStaleSettlingBounty(b, nowMs, maxAgeMs)) {
      b.status = "settlement_partial";
      b.settling_started_at = null;
      b.settlement_attempt_id = "";
      recoveredIds.push(b.id);
      for (const bat of db.payoutBatches || []) {
        if (bat.bounty_id === b.id && bat.status === "processing") {
          bat.status = "partial_failed";
        }
      }
    }
  }
  return { recoveredCount: recoveredIds.length, bountyIds: recoveredIds };
}

function hasValidSolanaPayoutWallet(wallet) {
  const clean = String(wallet || "").trim();
  return Boolean(clean && parsePublicKey(clean) && isClaimableSolanaWallet(clean));
}

/**
 * Sorts payout candidates so items with a valid claimable wallet and pending/broadcasting status
 * are attempted before failed or missing-wallet items (preventing chunk starvation).
 */
function sortPayoutCandidates(items = []) {
  return [...items].sort((a, b) => {
    const aValid = hasValidSolanaPayoutWallet(a.wallet) ? 1 : 0;
    const bValid = hasValidSolanaPayoutWallet(b.wallet) ? 1 : 0;
    if (bValid !== aValid) return bValid - aValid;

    const aStatusScore = a.status === "broadcasting" ? 2 : a.status === "pending" ? 1 : 0;
    const bStatusScore = b.status === "broadcasting" ? 2 : b.status === "pending" ? 1 : 0;
    if (bStatusScore !== aStatusScore) return bStatusScore - aStatusScore;

    const aAttempts = Number(a.attemptCount || 0);
    const bAttempts = Number(b.attemptCount || 0);
    if (aAttempts !== bAttempts) return aAttempts - bAttempts;

    const aCreated = String(a.createdAt || "");
    const bCreated = String(b.createdAt || "");
    return aCreated.localeCompare(bCreated);
  });
}

async function markPayoutItemPaid(itemId, signature) {
  if (hasDatabase()) {
    await sql(
      "update rmv_payout_items set external_ref = $2, status = 'paid', pending_tx_sig = '' where id = $1",
      [itemId, signature],
    );
    await sql(
      "update rmv_wallet_ledger set status = 'posted' where ref_type = 'bounty_payout' and ref_id = $1",
      [itemId],
    );
    return;
  }
  const memItem = getStore().payoutItems.find((p) => p.id === itemId);
  if (memItem) {
    memItem.status = "paid";
    memItem.external_ref = signature;
    memItem.pending_tx_sig = "";
  }
  const led = getStore().walletLedger.find(
    (l) => l.ref_type === "bounty_payout" && l.ref_id === itemId,
  );
  if (led) led.status = "posted";
}

async function markPayoutItemFailed(itemId, errorMsg, { keepPendingSig = "" } = {}) {
  const safeErr = String(errorMsg || "transfer_failed").slice(0, 200);
  if (hasDatabase()) {
    await sql(
      "update rmv_payout_items set status = 'failed', external_ref = $2, pending_tx_sig = $3 where id = $1",
      [itemId, safeErr, keepPendingSig],
    );
    await sql(
      "update rmv_wallet_ledger set status = 'failed' where ref_type = 'bounty_payout' and ref_id = $1",
      [itemId],
    );
    return;
  }
  const memItem = getStore().payoutItems.find((p) => p.id === itemId);
  if (memItem) {
    memItem.status = "failed";
    memItem.external_ref = safeErr;
    memItem.pending_tx_sig = keepPendingSig;
  }
  const led = getStore().walletLedger.find(
    (l) => l.ref_type === "bounty_payout" && l.ref_id === itemId,
  );
  if (led) led.status = "failed";
}

async function claimItemForBroadcast(itemId, txSig) {
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_payout_items
       set status = 'broadcasting',
           pending_tx_sig = $2,
           attempt_count = coalesce(attempt_count, 0) + 1
       where id = $1 and status = 'pending'
       returning id`,
      [itemId, txSig],
    );
    return res.rows.length > 0;
  }
  const memItem = getStore().payoutItems.find((p) => p.id === itemId);
  if (!memItem || memItem.status !== "pending") return false;
  memItem.status = "broadcasting";
  memItem.pending_tx_sig = txSig;
  memItem.attempt_count = Number(memItem.attempt_count || 0) + 1;
  return true;
}

async function resetItemToPendingAfterExpiredBroadcast(itemId, expectedStatus) {
  if (hasDatabase()) {
    const res = await sql(
      `update rmv_payout_items
       set status = 'pending', pending_tx_sig = ''
       where id = $1 and status = $2
       returning id`,
      [itemId, expectedStatus],
    );
    return res.rows.length > 0;
  }
  const memItem = getStore().payoutItems.find((p) => p.id === itemId);
  if (!memItem || memItem.status !== expectedStatus) return false;
  memItem.status = "pending";
  memItem.pending_tx_sig = "";
  return true;
}

async function executeSolanaPayouts(
  items,
  {
    asset = "SOL",
    chainFamily = "solana",
    network = getSolanaNetwork(),
    chunkSize = null,
    sendUsdc = sendSolanaSplUsdcPayout,
    sendSol = sendSolPayout,
    checkSigStatus = checkSolanaSignatureStatus,
    skipConfiguredCheck = false,
  } = {},
) {
  if (!skipConfiguredCheck && !solanaPayoutsConfigured()) {
    return { configured: false, transfers: [], processedCount: 0, remainingCount: 0, hasMore: false };
  }
  const useSplUsdc =
    String(asset || "").toUpperCase() === "USDC" &&
    String(chainFamily || "solana").toLowerCase() === "solana";
  const maxPerRun = resolveSettleChunkSize(chunkSize);
  const prioritized = sortPayoutCandidates(items);
  const batchSlice = prioritized.slice(0, maxPerRun);
  const remainingCount = Math.max(0, prioritized.length - batchSlice.length);
  const transfers = [];

  for (const item of batchSlice) {
    // 1. If a previous attempt left a pending_tx_sig (status 'broadcasting' or 'failed'),
    // ALWAYS check on-chain confirmation status BEFORE ever re-signing a new transaction!
    const priorSig = String(item.pendingTxSig || "").trim();
    if (priorSig) {
      const statusCheck = await checkSigStatus(priorSig, { network });
      if (statusCheck.state === "confirmed") {
        await markPayoutItemPaid(item.itemId, priorSig);
        transfers.push({
          itemId: item.itemId,
          ok: true,
          signature: priorSig,
          recoveredFromInFlight: true,
        });
        continue;
      }
      if (statusCheck.state === "pending" || statusCheck.state === "error") {
        // Never double-send while prior tx may still confirm on-chain
        transfers.push({
          itemId: item.itemId,
          ok: false,
          inFlight: true,
          signature: priorSig,
          error:
            statusCheck.error ||
            "Previous payout transaction is still confirming on-chain — retry shortly",
        });
        continue;
      }
      // Confirmed failed or expired/not_found on-chain -> safely reset to 'pending' before re-signing
      const expectedStatus = item.status === "broadcasting" ? "broadcasting" : "failed";
      const resetOk = await resetItemToPendingAfterExpiredBroadcast(item.itemId, expectedStatus);
      if (!resetOk) {
        transfers.push({
          itemId: item.itemId,
          ok: false,
          error: "Payout item state changed concurrently — skipped",
        });
        continue;
      }
    } else if (item.status === "failed") {
      // Transition retryable failed item (with no pending_tx_sig) to 'pending' before signing
      const resetOk = await resetItemToPendingAfterExpiredBroadcast(item.itemId, "failed");
      if (!resetOk) {
        transfers.push({
          itemId: item.itemId,
          ok: false,
          error: "Payout item state changed concurrently — skipped",
        });
        continue;
      }
    }

    const cleanWallet = String(item.wallet || "").trim();
    if (!hasValidSolanaPayoutWallet(cleanWallet)) {
      const errMsg = "No valid claimable Solana payout wallet configured";
      await markPayoutItemFailed(item.itemId, errMsg);
      transfers.push({ itemId: item.itemId, ok: false, error: errMsg });
      continue;
    }

    const onBeforeBroadcast = async (txSig) => {
      const claimed = await claimItemForBroadcast(item.itemId, txSig);
      if (!claimed) {
        return { ok: false, error: "Payout item already claimed by another attempt" };
      }
      return { ok: true };
    };

    const sent = useSplUsdc
      ? await sendUsdc({
          toWallet: cleanWallet,
          amountMicroUsdc: centsToMicroUsdc(item.amountCents),
          network,
          memo: `rmv:${item.itemId}`,
          onBeforeBroadcast,
        })
      : await sendSol({
          toWallet: cleanWallet,
          lamports: centsToLamports(item.amountCents),
          network,
          memo: `rmv:${item.itemId}`,
          onBeforeBroadcast,
        });

    if (sent.ok) {
      await markPayoutItemPaid(item.itemId, sent.signature);
    } else if (sent.abortedBeforeBroadcast) {
      // Leave item status untouched; another worker or guard prevented broadcast
    } else if (sent.uncertain && sent.signature) {
      // Confirmation timed out after broadcast: keep 'broadcasting' + pending_tx_sig so retry verifies on-chain first
    } else {
      await markPayoutItemFailed(item.itemId, sent.error || "transfer_failed", {
        keepPendingSig: sent.broadcast && sent.signature ? sent.signature : "",
      });
    }
    transfers.push({ itemId: item.itemId, ...sent });
  }

  return {
    configured: true,
    transfers,
    processedCount: transfers.length,
    remainingCount,
    hasMore: remainingCount > 0,
  };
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
  if (payoutRail === "solana_privy" || payoutRail === "solana_usdc") {
    if (!parsePublicKey(acct) || !isClaimableSolanaWallet(acct)) {
      return { ok: false, error: "Invalid or non-claimable Solana wallet address" };
    }
  } else if (payoutRail === "evm_usdc") {
    if (!isValidEvmAddress(acct)) {
      return { ok: false, error: "Invalid EVM wallet address" };
    }
  }
  const normalizedHandle = payoutRail === "evm_usdc" ? acct.toLowerCase() : acct;
  const id = createId("pay");
  if (hasDatabase()) {
    if (isDefault) {
      await sql("update rmv_payout_accounts set is_default = false where user_id = $1", [userId]);
    }
    await sql(
      `insert into rmv_payout_accounts (id, user_id, rail, handle, is_default, status)
       values ($1,$2,$3,$4,$5,'active')`,
      [id, userId, payoutRail, normalizedHandle.slice(0, 128), Boolean(isDefault)],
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
    handle: normalizedHandle.slice(0, 128),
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
      "select * from rmv_payout_accounts where user_id = $1 and status = 'active' order by is_default desc, created_at desc limit 50",
      [userId],
    );
    return res.rows;
  }
  return getStore()
    .payoutAccounts.filter((x) => x.userId === userId && x.status === "active")
    .sort((a, b) => Number(b.is_default) - Number(a.is_default))
    .slice(0, 50);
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
  bountyId = "",
  expectedAmountCents = null,
  rail = "solana_privy",
  txRef = "",
  metadata = {},
}) {
  const request = await getReviewRequestById(reviewRequestId);
  if (!request || (request.user_id || request.userId) !== creatorUserId) {
    return { ok: false, error: "Review request not found" };
  }
  const payoutRail = sanitizeRail(rail);
  const chainName = payoutRail === "evm_usdc" ? "evm" : "solana";
  const cleanTxRef = normalizeTxRef(txRef, chainName);
  const evmMode = isEvmTxRef(cleanTxRef, chainName);
  const cleanBountyId = String(bountyId || "").trim();
  const hasExpectedAmount =
    expectedAmountCents !== null &&
    expectedAmountCents !== undefined &&
    Number.isFinite(Number(expectedAmountCents));
  const expectedCents = hasExpectedAmount ? Math.floor(Number(expectedAmountCents)) : null;

  if (hasDatabase()) {
    try {
      return await withTransaction(async (txSql) => {
        if (cleanTxRef) {
          const spentDup = evmMode
            ? await txSql(
                "select tx_ref from rmv_spent_tx_refs where lower(tx_ref) = $1 limit 1",
                [cleanTxRef],
              )
            : await txSql("select tx_ref from rmv_spent_tx_refs where tx_ref = $1 limit 1", [
                cleanTxRef,
              ]);
          if (spentDup.rows.length > 0) {
            return {
              ok: false,
              error: "Transaction signature has already been used",
            };
          }
          const dup = evmMode
            ? await txSql(
                "select id from rmv_escrow_intents where lower(tx_ref) = $1 limit 1",
                [cleanTxRef],
              )
            : await txSql("select id from rmv_escrow_intents where tx_ref = $1 limit 1", [
                cleanTxRef,
              ]);
          if (dup.rows.length > 0) {
            return {
              ok: false,
              error: "Transaction signature has already been used to fund an escrow",
            };
          }
        }

        let bounty = null;
        if (cleanBountyId && hasExpectedAmount) {
          const bRes = await txSql(
            `select * from rmv_bounties
             where id = $1 and status = 'listed' and amount_cents = $2
               and review_request_id = $3 and creator_user_id = $4
             for update`,
            [cleanBountyId, expectedCents, reviewRequestId, creatorUserId],
          );
          bounty = bRes.rows[0] || null;
          if (!bounty) {
            return {
              ok: false,
              error: "Matching listed bounty not found, already funded, or amount changed",
            };
          }
        } else if (cleanBountyId) {
          const bRes = await txSql(
            `select * from rmv_bounties
             where id = $1 and status = 'listed'
               and review_request_id = $2 and creator_user_id = $3
             for update`,
            [cleanBountyId, reviewRequestId, creatorUserId],
          );
          bounty = bRes.rows[0] || null;
          if (!bounty) {
            return { ok: false, error: "Matching listed bounty not found or already funded" };
          }
        } else {
          const bRes = await txSql(
            `select * from rmv_bounties
             where review_request_id = $1 and creator_user_id = $2
             order by created_at desc limit 1 for update`,
            [reviewRequestId, creatorUserId],
          );
          bounty = bRes.rows[0] || null;
          if (!bounty) return { ok: false, error: "Create a bounty first" };
          if (bounty.status !== "listed") {
            return { ok: false, error: "Bounty is already funded or settled" };
          }
          if (hasExpectedAmount && Number(bounty.amount_cents) !== expectedCents) {
            return { ok: false, error: "Bounty amount does not match verified deposit" };
          }
        }

        const escrowId = createId("esc");
        if (cleanTxRef) {
          await txSql(
            `insert into rmv_spent_tx_refs (tx_ref, kind, ref_id)
             values ($1, 'bounty_fund', $2)`,
            [cleanTxRef, escrowId],
          );
        }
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
        await txSql("update rmv_bounties set status = 'funded' where id = $1 and status = 'listed'", [
          bounty.id,
        ]);
        return {
          ok: true,
          bountyId: bounty.id,
          escrowIntentId: escrowId,
          amountCents: bounty.amount_cents,
        };
      });
    } catch (err) {
      if (err?.code === "23505") {
        return { ok: false, error: "Transaction signature has already been used" };
      }
      throw err;
    }
  }

  const db = getStore();
  if (!db.spentTxRefs) db.spentTxRefs = [];
  if (
    cleanTxRef &&
    (db.spentTxRefs.some((x) => matchesTxRef(typeof x === "string" ? x : x?.tx_ref, cleanTxRef, evmMode)) ||
      db.escrowIntents.some((x) => matchesTxRef(x?.tx_ref, cleanTxRef, evmMode)))
  ) {
    return { ok: false, error: "Transaction signature has already been used to fund an escrow" };
  }

  let bounty = null;
  if (cleanBountyId) {
    bounty = db.bounties.find(
      (x) =>
        x.id === cleanBountyId &&
        x.review_request_id === reviewRequestId &&
        x.creator_user_id === creatorUserId &&
        x.status === "listed" &&
        (!hasExpectedAmount || Number(x.amount_cents) === expectedCents),
    );
    if (!bounty) {
      return {
        ok: false,
        error: "Matching listed bounty not found, already funded, or amount changed",
      };
    }
  } else {
    bounty = [...db.bounties]
      .reverse()
      .find((x) => x.review_request_id === reviewRequestId && x.creator_user_id === creatorUserId);
    if (!bounty) return { ok: false, error: "Create a bounty first" };
    if (bounty.status !== "listed") return { ok: false, error: "Bounty is already funded or settled" };
    if (hasExpectedAmount && Number(bounty.amount_cents) !== expectedCents) {
      return { ok: false, error: "Bounty amount does not match verified deposit" };
    }
  }

  const escrowId = createId("esc");
  const nowIso = new Date().toISOString();
  if (cleanTxRef) {
    db.spentTxRefs.push({
      tx_ref: cleanTxRef,
      kind: "bounty_fund",
      ref_id: escrowId,
      created_at: nowIso,
    });
  }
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
    created_at: nowIso,
  });
  bounty.status = "funded";
  return {
    ok: true,
    bountyId: bounty.id,
    escrowIntentId: escrowId,
    amountCents: bounty.amount_cents,
  };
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

  if (hasDatabase()) {
    return withTransaction(async (txSql) => {
      const bRes = await txSql(
        `select id, status from rmv_bounties
         where review_request_id = $1 and creator_user_id = $2
         order by created_at desc limit 1 for update`,
        [reviewRequestId, creatorUserId],
      );
      const latestBounty = bRes.rows[0] || null;
      if (
        latestBounty &&
        ["settled", "settling", "settlement_partial"].includes(latestBounty.status)
      ) {
        return {
          ok: false,
          error: "Cannot re-rank reviews after the campaign has started settling",
        };
      }

      const existing = await txSql("select id from rmv_reviews where request_id = $1", [
        reviewRequestId,
      ]);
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

  const latestBounty = await getLatestBountyForRequest(reviewRequestId, creatorUserId);
  if (
    latestBounty &&
    ["settled", "settling", "settlement_partial"].includes(latestBounty.status)
  ) {
    return {
      ok: false,
      error: "Cannot re-rank reviews after the campaign has started settling",
    };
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

function checkSettlementDisbursementAvailability({
  bountyChainFamily,
  escrowChain,
  bountyNetwork,
}) {
  const isEvm =
    bountyChainFamily === "evm" || String(escrowChain || "").toLowerCase() === "evm";
  if (isEvm) {
    return {
      ok: false,
      status: 503,
      error:
        "Automated EVM USDC payout disbursement is not configured yet. Please contact support or settle via Solana USDC.",
    };
  }
  const isSolanaChain =
    bountyChainFamily === "solana" &&
    String(escrowChain || "solana").toLowerCase() === "solana";
  const liveSolana = isSolanaChain && solanaPayoutsConfigured();
  if (!liveSolana) {
    const allowLocalMemoryMock =
      !hasDatabase() &&
      process.env.NODE_ENV !== "production" &&
      bountyNetwork !== "mainnet-beta";
    if (!allowLocalMemoryMock) {
      return {
        ok: false,
        status: 503,
        error: "Solana treasury payout signer (SOLANA_TREASURY_SECRET_KEY) is not configured.",
      };
    }
  }
  return { ok: true, isSolanaChain, liveSolana };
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

  const attemptId = createId("att");

  if (hasDatabase()) {
    // Phase 1: Atomically lock & claim a funded bounty OR retry unpaid items of a settlement_partial bounty
    const prep = await withTransaction(async (txSql) => {
      const bRes = await txSql(
        `select * from rmv_bounties
         where review_request_id = $1 and creator_user_id = $2
         order by created_at desc limit 1 for update`,
        [reviewRequestId, creatorUserId],
      );
      const bounty = bRes.rows[0];
      if (!bounty) return { ok: false, error: "Bounty not found" };
      if (bounty.status === "settled") {
        return { ok: false, error: "Bounty is already settled" };
      }
      const isStaleSettling = bounty.status === "settling" && isStaleSettlingBounty(bounty);
      if (bounty.status === "settling" && !isStaleSettling) {
        return {
          ok: false,
          error: "Bounty is currently settling — please wait a moment and retry if incomplete",
        };
      }

      const bountyAsset = String(bounty.asset || "USDC").toUpperCase();
      const bountyChainFamily =
        String(bounty.chain_family || "solana").toLowerCase() === "evm" ? "evm" : "solana";
      const bountyNetwork =
        bounty.network === "mainnet-beta" ? "mainnet-beta" : bounty.network || getSolanaNetwork();
      const feeBps = Number(bounty.platform_fee_bps ?? PLATFORM_FEE_BPS);

      // Idempotent retry path for settlement_partial OR stale (>5 min) interrupted settling bounties
      if (bounty.status === "settlement_partial" || isStaleSettling) {
        const batRes = await txSql(
          "select * from rmv_payout_batches where bounty_id = $1 limit 1 for update",
          [bounty.id],
        );
        const batch = batRes.rows[0];
        if (!batch) return { ok: false, error: "Payout batch not found for partial settlement" };

        const escRes = await txSql(
          "select * from rmv_escrow_intents where id = $1 for update",
          [batch.escrow_intent_id],
        );
        const escrow = escRes.rows[0];
        if (!escrow) return { ok: false, error: "Escrow record not found" };

        const availability = checkSettlementDisbursementAvailability({
          bountyChainFamily,
          escrowChain: escrow.chain,
          bountyNetwork,
        });
        if (!availability.ok) return availability;
        const { isSolanaChain, liveSolana } = availability;

        const itemsRes = await txSql(
          "select * from rmv_payout_items where batch_id = $1 order by created_at asc for update",
          [batch.id],
        );
        const retryRows = itemsRes.rows.filter((it) => it.status !== "paid");

        const claim = await txSql(
          `update rmv_bounties
           set status = 'settling', settling_started_at = now(), settlement_attempt_id = $2
           where id = $1 and status in ('settlement_partial', 'settling')
           returning id`,
          [bounty.id, attemptId],
        );
        if (!claim.rows.length) {
          return { ok: false, error: "Bounty already claimed for retry" };
        }
        await txSql(
          "update rmv_payout_batches set status = 'processing', updated_at = now() where id = $1",
          [batch.id],
        );

        const payoutItems = [];
        for (const it of retryRows) {
          const resolved = isSolanaChain
            ? await resolveWinnerSolanaWalletTx(txSql, it.reviewer_user_id)
            : { accountId: it.payout_account_id || null, rail: it.payout_rail, wallet: "" };

          if (resolved.accountId && resolved.accountId !== it.payout_account_id) {
            await txSql(
              "update rmv_payout_items set payout_account_id = $2 where id = $1",
              [it.id, resolved.accountId],
            );
          }

          payoutItems.push({
            itemId: it.id,
            reviewerUserId: it.reviewer_user_id,
            amountCents: Number(it.amount_cents || 0),
            rail: resolved.rail || it.payout_rail || escrow.rail,
            wallet: resolved.wallet,
            status: it.status || "pending",
            pendingTxSig: String(it.pending_tx_sig || "").trim(),
            attemptCount: Number(it.attempt_count || 0),
            createdAt: it.created_at ? String(it.created_at) : "",
          });
        }

        return {
          ok: true,
          isRetry: true,
          attemptId,
          liveSolana,
          asset: bountyAsset,
          chainFamily: bountyChainFamily,
          network: bountyNetwork,
          bountyId: bounty.id,
          escrowId: escrow.id,
          batchId: batch.id,
          winnerCount: Number(batch.winner_count || itemsRes.rows.length),
          perWinnerCents: Number(itemsRes.rows[0]?.amount_cents || 0),
          platformFeeBps: feeBps,
          platformFeeCents: Number(batch.platform_fee_cents || 0),
          netPayoutCents: Number(batch.total_cents || 0),
          payoutItems: sortPayoutCandidates(payoutItems),
        };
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

      // Fail closed BEFORE mutating bounty/batch/ledger state if real payout signer is unavailable
      const availability = checkSettlementDisbursementAvailability({
        bountyChainFamily,
        escrowChain: escrow.chain,
        bountyNetwork,
      });
      if (!availability.ok) return availability;
      const { isSolanaChain, liveSolana } = availability;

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

      // Atomically mark settling with timestamp + fencing token before releasing lock
      const claim = await txSql(
        `update rmv_bounties
         set status = 'settling', settling_started_at = now(), settlement_attempt_id = $2
         where id = $1 and status = 'funded'
         returning id`,
        [bounty.id, attemptId],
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

      const payoutItems = [];
      for (let i = 0; i < selected.length; i += 1) {
        const row = selected[i];
        const shareCents = shares[i];
        const resolved = isSolanaChain
          ? await resolveWinnerSolanaWalletTx(txSql, row.reviewer_user_id)
          : { accountId: null, rail: escrow.rail || "evm_usdc", wallet: "" };
        const itemId = createId("pit");

        await txSql(
          `insert into rmv_payout_items (id, batch_id, review_id, reviewer_user_id, payout_account_id, payout_rail, amount_cents, status, external_ref, pending_tx_sig, attempt_count)
           values ($1,$2,$3,$4,$5,$6,$7,'pending','','',0)`,
          [
            itemId,
            batchId,
            row.id,
            row.reviewer_user_id,
            resolved.accountId,
            resolved.rail || escrow.rail || "solana_privy",
            shareCents,
          ],
        );
        await txSql(
          `insert into rmv_wallet_ledger (id, user_id, ref_type, ref_id, amount_cents, direction, status, metadata)
           values ($1,$2,'bounty_payout',$3,$4,'credit','pending',$5::jsonb)`,
          [
            createId("led"),
            row.reviewer_user_id,
            itemId,
            shareCents,
            JSON.stringify({ batchId, reviewRequestId }),
          ],
        );
        payoutItems.push({
          itemId,
          reviewerUserId: row.reviewer_user_id,
          amountCents: shareCents,
          rail: resolved.rail || escrow.rail,
          wallet: resolved.wallet,
          status: "pending",
          pendingTxSig: "",
          attemptCount: 0,
          createdAt: new Date().toISOString(),
        });
      }

      return {
        ok: true,
        isRetry: false,
        attemptId,
        liveSolana,
        asset: bountyAsset,
        chainFamily: bountyChainFamily,
        network: bountyNetwork,
        bountyId: bounty.id,
        escrowId: escrow.id,
        batchId,
        winnerCount: selected.length,
        perWinnerCents: shares[0] || 0,
        platformFeeBps: feeBps,
        platformFeeCents: feeCents,
        netPayoutCents: totalCents,
        payoutItems: sortPayoutCandidates(payoutItems),
      };
    });

    if (!prep.ok) return prep;

    // Phase 2: Execute on-chain Solana payouts outside transaction, then finalize DB statuses fenced by settlement_attempt_id
    let chainPayouts = { configured: false, transfers: [] };
    try {
      if (prep.liveSolana && prep.payoutItems.length > 0) {
        chainPayouts = await executeSolanaPayouts(prep.payoutItems, {
          asset: prep.asset,
          chainFamily: prep.chainFamily,
          network: prep.network,
        });
      }
    } catch (err) {
      await withTransaction(async (txSql) => {
        const fenced = await txSql(
          `update rmv_bounties
           set status = 'settlement_partial', settling_started_at = null, settlement_attempt_id = ''
           where id = $1 and settlement_attempt_id = $2
           returning id`,
          [prep.bountyId, prep.attemptId],
        );
        if (fenced.rows.length > 0) {
          await txSql(
            "update rmv_payout_batches set status = 'partial_failed', updated_at = now() where id = $1",
            [prep.batchId],
          );
          await txSql(
            "update rmv_escrow_intents set status = 'settlement_partial' where id = $1",
            [prep.escrowId],
          );
        }
      });
      throw err;
    }

    let remainingCount = 0;
    let failedCount = 0;
    let paidCount = 0;
    await withTransaction(async (txSql) => {
      const statsRes = await txSql(
        `select
           count(*) filter (where status <> 'paid')::int as remaining_cnt,
           count(*) filter (where status = 'failed')::int as failed_cnt,
           count(*) filter (where status = 'paid')::int as paid_cnt
         from rmv_payout_items
         where batch_id = $1`,
        [prep.batchId],
      );
      remainingCount = Number(statsRes.rows[0]?.remaining_cnt || 0);
      failedCount = Number(statsRes.rows[0]?.failed_cnt || 0);
      paidCount = Number(statsRes.rows[0]?.paid_cnt || 0);
      const anyUnpaid = remainingCount > 0;
      const finalBatchStatus = anyUnpaid ? "partial_failed" : "completed";
      const finalBountyStatus = anyUnpaid ? "settlement_partial" : "settled";

      const fenced = await txSql(
        `update rmv_bounties
         set status = $2, settling_started_at = null, settlement_attempt_id = ''
         where id = $1 and settlement_attempt_id = $3
         returning id`,
        [prep.bountyId, finalBountyStatus, prep.attemptId],
      );
      if (fenced.rows.length > 0) {
        await txSql("update rmv_payout_batches set status = $2, updated_at = now() where id = $1", [
          prep.batchId,
          finalBatchStatus,
        ]);
        await txSql("update rmv_escrow_intents set status = $2 where id = $1", [
          prep.escrowId,
          finalBountyStatus,
        ]);
        if (!anyUnpaid) {
          await txSql("update rmv_review_requests set status = 'closed' where id = $1", [
            reviewRequestId,
          ]);
        }
      }
    });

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
      hasMore: remainingCount > 0,
      remainingCount,
      failedCount,
      paidCount,
    };
  }

  // Memory-store fallback
  const db = getStore();
  const bounty = [...db.bounties]
    .reverse()
    .find((x) => x.review_request_id === reviewRequestId && x.creator_user_id === creatorUserId);
  if (!bounty) return { ok: false, error: "Bounty not found" };
  if (bounty.status === "settled") {
    return { ok: false, error: "Bounty already settled" };
  }
  const isStaleSettlingMem = bounty.status === "settling" && isStaleSettlingBounty(bounty);
  if (bounty.status === "settling" && !isStaleSettlingMem) {
    return {
      ok: false,
      error: "Bounty is currently settling — please wait a moment and retry if incomplete",
    };
  }

  const bountyAsset = String(bounty.asset || "USDC").toUpperCase();
  const bountyChainFamily =
    String(bounty.chain_family || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const bountyNetwork =
    bounty.network === "mainnet-beta" ? "mainnet-beta" : bounty.network || getSolanaNetwork();
  const feeBps = Number(bounty.platform_fee_bps ?? PLATFORM_FEE_BPS);

  // Idempotent retry path for settlement_partial or stale settling in memory store
  if (bounty.status === "settlement_partial" || isStaleSettlingMem) {
    const batchRecord = db.payoutBatches.find((b) => b.bounty_id === bounty.id);
    if (!batchRecord) return { ok: false, error: "Payout batch not found for partial settlement" };
    const escrow = db.escrowIntents.find((x) => x.id === batchRecord.escrow_intent_id);
    if (!escrow) return { ok: false, error: "Escrow record not found" };

    const availability = checkSettlementDisbursementAvailability({
      bountyChainFamily,
      escrowChain: escrow.chain,
      bountyNetwork,
    });
    if (!availability.ok) return availability;
    const { isSolanaChain, liveSolana } = availability;

    bounty.status = "settling";
    bounty.settling_started_at = new Date().toISOString();
    bounty.settlement_attempt_id = attemptId;
    batchRecord.status = "processing";

    const allItems = db.payoutItems.filter((p) => p.batch_id === batchRecord.id);
    const retryItems = allItems.filter((p) => p.status !== "paid");
    const payouts = [];
    for (const item of retryItems) {
      const resolved = isSolanaChain
        ? resolveWinnerSolanaWalletMem(db, item.reviewer_user_id)
        : { accountId: item.payout_account_id || null, rail: item.payout_rail, wallet: "" };
      if (resolved.accountId) item.payout_account_id = resolved.accountId;
      if (!liveSolana) {
        // Local non-prod in-memory unit-test path only
        item.status = "paid";
        if (!item.external_ref) item.external_ref = `ledger-${item.id}`;
        const led = db.walletLedger.find(
          (l) => l.ref_type === "bounty_payout" && l.ref_id === item.id,
        );
        if (led) led.status = "posted";
      }
      payouts.push({
        itemId: item.id,
        reviewerUserId: item.reviewer_user_id,
        amountCents: Number(item.amount_cents || 0),
        rail: resolved.rail || item.payout_rail || escrow.rail,
        wallet: resolved.wallet,
        status: item.status || "pending",
        pendingTxSig: String(item.pending_tx_sig || "").trim(),
        attemptCount: Number(item.attempt_count || 0),
        createdAt: item.created_at || "",
      });
    }

    const sortedPayouts = sortPayoutCandidates(payouts);
    const chainPayouts =
      liveSolana && sortedPayouts.length > 0
        ? await executeSolanaPayouts(sortedPayouts, {
            asset: bountyAsset,
            chainFamily: bountyChainFamily,
            network: bountyNetwork,
          })
        : { configured: false, transfers: [] };

    const batchItemsAfter = db.payoutItems.filter((p) => p.batch_id === batchRecord.id);
    const remainingCount = batchItemsAfter.filter((p) => p.status !== "paid").length;
    const failedCount = batchItemsAfter.filter((p) => p.status === "failed").length;
    const paidCount = batchItemsAfter.filter((p) => p.status === "paid").length;
    const anyUnpaid = remainingCount > 0;

    if (bounty.settlement_attempt_id === attemptId) {
      batchRecord.status = anyUnpaid ? "partial_failed" : "completed";
      bounty.status = anyUnpaid ? "settlement_partial" : "settled";
      bounty.settling_started_at = null;
      bounty.settlement_attempt_id = "";
      escrow.status = bounty.status;
      if (!anyUnpaid) {
        const reqRow = db.reviewRequests.find((r) => r.id === reviewRequestId);
        if (reqRow) reqRow.status = "closed";
      }
    }

    return {
      ok: true,
      batchId: batchRecord.id,
      winnerCount: batchRecord.winner_count,
      perWinnerCents: Number(allItems[0]?.amount_cents || 0),
      platformFeeBps: feeBps,
      platformFeeCents: batchRecord.platform_fee_cents,
      netPayoutCents: batchRecord.total_cents,
      payouts: sortedPayouts,
      chainPayouts,
      hasMore: remainingCount > 0,
      remainingCount,
      failedCount,
      paidCount,
    };
  }

  if (bounty.status !== "funded") {
    return { ok: false, error: "Fund escrow before settling" };
  }
  const escrow = [...db.escrowIntents]
    .reverse()
    .find((x) => x.bounty_id === bounty.id && x.status === "funded");
  if (!escrow) return { ok: false, error: "Fund escrow before settling" };

  // Fail closed BEFORE mutating bounty/batch/ledger state
  const availability = checkSettlementDisbursementAvailability({
    bountyChainFamily,
    escrowChain: escrow.chain,
    bountyNetwork,
  });
  if (!availability.ok) return availability;
  const { isSolanaChain, liveSolana } = availability;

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
  bounty.settling_started_at = new Date().toISOString();
  bounty.settlement_attempt_id = attemptId;
  const batchId = createId("bat");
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
    const resolved = isSolanaChain
      ? resolveWinnerSolanaWalletMem(db, row.reviewerUserId)
      : { accountId: null, rail: escrow.rail || "evm_usdc", wallet: "" };
    const itemId = createId("pit");
    const nowIso = new Date().toISOString();
    db.payoutItems.push({
      id: itemId,
      batch_id: batchId,
      review_id: row.id,
      reviewer_user_id: row.reviewerUserId,
      payout_account_id: resolved.accountId,
      payout_rail: resolved.rail || escrow.rail,
      amount_cents: shareCents,
      status: liveSolana ? "pending" : "paid",
      external_ref: liveSolana ? "" : `ledger-${itemId}`,
      pending_tx_sig: "",
      attempt_count: 0,
      created_at: nowIso,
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
      created_at: nowIso,
    });
    payouts.push({
      itemId,
      reviewerUserId: row.reviewerUserId,
      amountCents: shareCents,
      rail: resolved.rail || escrow.rail,
      wallet: resolved.wallet,
      status: liveSolana ? "pending" : "paid",
      pendingTxSig: "",
      attemptCount: 0,
      createdAt: nowIso,
    });
  }

  const sortedPayouts = sortPayoutCandidates(payouts);
  const chainPayouts = liveSolana
    ? await executeSolanaPayouts(sortedPayouts, {
        asset: bountyAsset,
        chainFamily: bountyChainFamily,
        network: bountyNetwork,
      })
    : { configured: false, transfers: [] };

  const batchItemsAfter = db.payoutItems.filter((p) => p.batch_id === batchId);
  const remainingCount = batchItemsAfter.filter((p) => p.status !== "paid").length;
  const failedCount = batchItemsAfter.filter((p) => p.status === "failed").length;
  const paidCount = batchItemsAfter.filter((p) => p.status === "paid").length;
  const anyUnpaid = remainingCount > 0;

  if (bounty.settlement_attempt_id === attemptId) {
    batchRecord.status = anyUnpaid ? "partial_failed" : "completed";
    bounty.status = anyUnpaid ? "settlement_partial" : "settled";
    bounty.settling_started_at = null;
    bounty.settlement_attempt_id = "";
    escrow.status = bounty.status;
    if (!anyUnpaid) {
      const reqRow = db.reviewRequests.find((r) => r.id === reviewRequestId);
      if (reqRow) reqRow.status = "closed";
    }
  }

  return {
    ok: true,
    batchId,
    winnerCount: selected.length,
    perWinnerCents: shares[0] || 0,
    platformFeeBps: feeBps,
    platformFeeCents: feeCents,
    netPayoutCents: totalCents,
    payouts: sortedPayouts,
    chainPayouts,
    hasMore: remainingCount > 0,
    remainingCount,
    failedCount,
    paidCount,
  };
}

function checkBountyFundingAmount(bounty, cleanAsset, amountMicroUsdc, lamports) {
  const cents = Number(bounty?.amount_cents || 0);
  if (!Number.isFinite(cents) || cents <= 0) {
    return { exact: false, sufficient: false };
  }
  if (cleanAsset === "USDC") {
    const required = centsToMicroUsdc(cents);
    const actual = typeof amountMicroUsdc === "bigint" ? amountMicroUsdc : BigInt(amountMicroUsdc || 0);
    return {
      exact: required > 0n && actual === required,
      sufficient: required > 0n && actual >= required,
    };
  }
  const required = centsToLamports(cents);
  const actual = Number(lamports || 0);
  return {
    exact: required > 0 && actual === required,
    sufficient: required > 0 && actual >= required,
  };
}

/**
 * Locate a pending (`status = 'listed'`) Solana bounty matching an incoming on-chain transfer
 * by memo hint (`bty_...` / `req_...`) first, then by sender wallet + amount.
 */
export async function findPendingSolanaBountyForFunding({
  bountyIdHint = "",
  reviewRequestIdHint = "",
  fromWallet = "",
  asset = "USDC",
  amountMicroUsdc = 0n,
  lamports = 0,
} = {}) {
  const cleanAsset = String(asset || "USDC").trim().toUpperCase() === "SOL" ? "SOL" : "USDC";
  const cleanBountyHint = String(bountyIdHint || "").trim();
  const cleanReqHint = String(reviewRequestIdHint || "").trim();
  const cleanWallet = String(fromWallet || "").trim();

  if (hasDatabase()) {
    if (cleanBountyHint) {
      const res = await sql(
        `select * from rmv_bounties
         where id = $1
           and status = 'listed'
           and lower(coalesce(chain_family, 'solana')) = 'solana'
           and upper(coalesce(asset, 'USDC')) = $2
         limit 1`,
        [cleanBountyHint, cleanAsset],
      );
      const row = res.rows[0];
      if (row && checkBountyFundingAmount(row, cleanAsset, amountMicroUsdc, lamports).sufficient) {
        return row;
      }
    }

    if (cleanReqHint) {
      const res = await sql(
        `select * from rmv_bounties
         where review_request_id = $1
           and status = 'listed'
           and lower(coalesce(chain_family, 'solana')) = 'solana'
           and upper(coalesce(asset, 'USDC')) = $2
         order by created_at desc
         limit 5`,
        [cleanReqHint, cleanAsset],
      );
      for (const row of res.rows) {
        if (checkBountyFundingAmount(row, cleanAsset, amountMicroUsdc, lamports).sufficient) {
          return row;
        }
      }
    }

    if (cleanWallet) {
      const res = await sql(
        `select b.* from rmv_bounties b
         where b.status = 'listed'
           and lower(coalesce(b.chain_family, 'solana')) = 'solana'
           and upper(coalesce(b.asset, 'USDC')) = $2
           and b.creator_user_id in (
             select id from rmv_users where wallet = $1
             union
             select user_id from rmv_payout_accounts where handle = $1 and status = 'active'
             union
             select user_id from rmv_payout_destinations where address = $1
           )
         order by b.created_at desc
         limit 25`,
        [cleanWallet, cleanAsset],
      );
      const exactMatches = res.rows.filter(
        (r) => checkBountyFundingAmount(r, cleanAsset, amountMicroUsdc, lamports).exact,
      );
      if (exactMatches.length === 1) return exactMatches[0];
      if (exactMatches.length > 1) return null;
      const sufficient = res.rows.filter(
        (r) => checkBountyFundingAmount(r, cleanAsset, amountMicroUsdc, lamports).sufficient,
      );
      if (sufficient.length === 1) return sufficient[0];
    }

    return null;
  }

  const db = getStore();
  const listedSolana = (db.bounties || [])
    .filter(
      (b) =>
        b.status === "listed" &&
        String(b.chain_family || "solana").toLowerCase() === "solana" &&
        String(b.asset || "USDC").toUpperCase() === cleanAsset,
    )
    .slice()
    .reverse();

  if (cleanBountyHint) {
    const match = listedSolana.find(
      (b) =>
        b.id === cleanBountyHint &&
        checkBountyFundingAmount(b, cleanAsset, amountMicroUsdc, lamports).sufficient,
    );
    if (match) return match;
  }

  if (cleanReqHint) {
    const match = listedSolana.find(
      (b) =>
        b.review_request_id === cleanReqHint &&
        checkBountyFundingAmount(b, cleanAsset, amountMicroUsdc, lamports).sufficient,
    );
    if (match) return match;
  }

  if (cleanWallet) {
    const ownerIds = new Set();
    for (const u of db.users || []) {
      if (String(u.wallet || "").trim() === cleanWallet) ownerIds.add(u.id);
    }
    for (const a of db.payoutAccounts || []) {
      if (a.status === "active" && String(a.handle || "").trim() === cleanWallet) {
        ownerIds.add(a.userId || a.user_id);
      }
    }
    for (const d of db.payoutDestinations || []) {
      if (String(d.address || "").trim() === cleanWallet) {
        ownerIds.add(d.userId || d.user_id);
      }
    }
    const candidates = listedSolana.filter((b) => ownerIds.has(b.creator_user_id));
    const exactMatches = candidates.filter(
      (b) => checkBountyFundingAmount(b, cleanAsset, amountMicroUsdc, lamports).exact,
    );
    if (exactMatches.length === 1) return exactMatches[0];
    if (exactMatches.length > 1) return null;
    const sufficient = candidates.filter(
      (b) => checkBountyFundingAmount(b, cleanAsset, amountMicroUsdc, lamports).sufficient,
    );
    if (sufficient.length === 1) return sufficient[0];
  }

  return null;
}
