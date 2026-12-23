import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { getVideoForUser } from "./repositories.js";
import { publicReviewerHandle } from "../api/validation.js";
import {
  formatCodePrefix,
  generateOneTimeAccessCode,
  hashAccessCode,
} from "../rmv/accessCodes.js";

function computeCodeStatus(row) {
  if (row.redeemed_at || row.redeemedAt) return "redeemed";
  const exp = row.expires_at || row.expiresAt;
  if (exp && new Date(exp).getTime() <= Date.now()) return "expired";
  return "active";
}

function serializeCodeRow(row) {
  const recipientId = row.recipient_user_id || row.recipientUserId || "";
  const redeemedBy = row.redeemed_by_user_id || row.redeemedByUserId || "";
  return {
    id: row.id,
    videoId: row.video_id || row.videoId,
    codePrefix: row.code_prefix || row.codePrefix || "RMV-••••",
    label: row.label || "",
    recipientUserId: recipientId,
    recipientHandle: recipientId ? publicReviewerHandle(recipientId) : "",
    redeemedAt: row.redeemed_at || row.redeemedAt || null,
    redeemedByHandle: redeemedBy ? publicReviewerHandle(redeemedBy) : "",
    expiresAt: row.expires_at || row.expiresAt || null,
    createdAt: row.created_at || row.createdAt || null,
    status: computeCodeStatus(row),
  };
}

/**
 * Generates 1..25 single-use access codes for a creator's private video.
 * Plaintext codes are returned ONLY in this creation response; only SHA-256 hashes are persisted.
 */
export async function createVideoAccessCodes({
  videoId,
  creatorUserId,
  count = 1,
  label = "",
  recipientUserId = "",
  expiresInHours = 168,
  txSql = null,
}) {
  let owned = null;
  if (hasDatabase() && txSql) {
    const ownedRes = await txSql(
      "select id from rmv_videos where id = $1 and user_id = $2 limit 1",
      [videoId, creatorUserId],
    );
    owned = ownedRes.rows[0] || null;
  } else {
    owned = await getVideoForUser(videoId, creatorUserId);
  }
  if (!owned) return { ok: false, error: "Video not found" };

  const qty = Math.max(1, Math.min(25, Math.floor(Number(count) || 1)));
  const cleanLabel = String(label || "").trim().slice(0, 120);
  const cleanRecipient = String(recipientUserId || "").trim().slice(0, 64);
  const hours = Number(expiresInHours);
  const expiresAt =
    Number.isFinite(hours) && hours > 0
      ? new Date(Date.now() + Math.min(hours, 24 * 365) * 3600_000).toISOString()
      : null;

  const generated = [];
  for (let i = 0; i < qty; i += 1) {
    const code = generateOneTimeAccessCode();
    const id = createId("vac");
    const codeHash = hashAccessCode(code);
    const codePrefix = formatCodePrefix(code);
    generated.push({
      id,
      code,
      codeHash,
      codePrefix,
      label: qty > 1 && cleanLabel ? `${cleanLabel} #${i + 1}` : cleanLabel,
      recipientUserId: cleanRecipient,
      expiresAt,
      createdAt: new Date().toISOString(),
    });
  }

  if (hasDatabase()) {
    const insertAll = async (runSql) => {
      for (const item of generated) {
        await runSql(
          `insert into rmv_video_access_codes
             (id, video_id, creator_user_id, code_hash, code_prefix, label, recipient_user_id, expires_at)
           values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            item.id,
            videoId,
            creatorUserId,
            item.codeHash,
            item.codePrefix,
            item.label,
            item.recipientUserId,
            item.expiresAt,
          ],
        );
      }
    };
    if (txSql) {
      await insertAll(txSql);
    } else {
      await withTransaction(insertAll);
    }
  } else {
    const db = getStore();
    for (const item of generated) {
      db.videoAccessCodes.push({
        id: item.id,
        video_id: videoId,
        creator_user_id: creatorUserId,
        code_hash: item.codeHash,
        code_prefix: item.codePrefix,
        label: item.label,
        recipient_user_id: item.recipientUserId,
        redeemed_at: null,
        redeemed_by_user_id: "",
        expires_at: item.expiresAt,
        created_at: item.createdAt,
      });
    }
  }

  return {
    ok: true,
    codes: generated.map((g) => ({
      id: g.id,
      videoId,
      code: g.code,
      codePrefix: g.codePrefix,
      label: g.label,
      recipientUserId: g.recipientUserId,
      recipientHandle: g.recipientUserId ? publicReviewerHandle(g.recipientUserId) : "",
      expiresAt: g.expiresAt,
      createdAt: g.createdAt,
      status: "active",
    })),
  };
}

export async function listVideoAccessCodes({ videoId, creatorUserId }) {
  const owned = await getVideoForUser(videoId, creatorUserId);
  if (!owned) return { ok: false, error: "Video not found" };

  if (hasDatabase()) {
    const res = await sql(
      `select id, video_id, code_prefix, label, recipient_user_id,
              redeemed_at, redeemed_by_user_id, expires_at, created_at
       from rmv_video_access_codes
       where video_id = $1 and creator_user_id = $2
       order by created_at desc
       limit 200`,
      [videoId, creatorUserId],
    );
    return { ok: true, codes: res.rows.map(serializeCodeRow) };
  }

  const rows = (getStore().videoAccessCodes || [])
    .filter((c) => c.video_id === videoId && c.creator_user_id === creatorUserId)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, 200);
  return { ok: true, codes: rows.map(serializeCodeRow) };
}

export async function revokeVideoAccessCode({ videoId, creatorUserId, codeId }) {
  const owned = await getVideoForUser(videoId, creatorUserId);
  if (!owned) return { ok: false, error: "Video not found" };
  const cleanId = String(codeId || "").trim();
  if (!cleanId) return { ok: false, error: "codeId is required" };

  if (hasDatabase()) {
    const res = await sql(
      `delete from rmv_video_access_codes
       where id = $1 and video_id = $2 and creator_user_id = $3 and redeemed_at is null
       returning id`,
      [cleanId, videoId, creatorUserId],
    );
    if (!res.rows.length) {
      return { ok: false, error: "Active code not found or already redeemed" };
    }
    return { ok: true, id: cleanId };
  }

  const db = getStore();
  const idx = db.videoAccessCodes.findIndex(
    (c) =>
      c.id === cleanId &&
      c.video_id === videoId &&
      c.creator_user_id === creatorUserId &&
      !c.redeemed_at,
  );
  if (idx === -1) return { ok: false, error: "Active code not found or already redeemed" };
  db.videoAccessCodes.splice(idx, 1);
  return { ok: true, id: cleanId };
}

/**
 * Atomically redeems a single-use access code for a private video.
 * Burns the code immediately so no second person can ever reuse it.
 */
export async function redeemVideoAccessCode({ videoId, code, userId = "" }) {
  const codeHash = hashAccessCode(code);
  if (!codeHash) {
    return { ok: false, error: "Enter a valid one-time access code." };
  }
  const cleanUserId = String(userId || "").trim();

  if (hasDatabase()) {
    return withTransaction(async (txSql) => {
      const check = await txSql(
        `select id, recipient_user_id, redeemed_at, expires_at
         from rmv_video_access_codes
         where video_id = $1 and code_hash = $2
         limit 1 for update`,
        [videoId, codeHash],
      );
      const row = check.rows[0];
      if (!row) {
        return { ok: false, error: "Invalid access code for this video." };
      }
      if (row.redeemed_at) {
        return { ok: false, error: "This one-time access code has already been used." };
      }
      if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
        return { ok: false, error: "This access code has expired." };
      }
      if (row.recipient_user_id) {
        if (!cleanUserId) {
          return {
            ok: false,
            status: 401,
            error: "Sign in to redeem this personal invite code.",
          };
        }
        if (row.recipient_user_id !== cleanUserId) {
          return {
            ok: false,
            status: 403,
            error: "This invite code was issued for another account.",
          };
        }
      }

      const burned = await txSql(
        `update rmv_video_access_codes
         set redeemed_at = now(), redeemed_by_user_id = $2
         where id = $1 and redeemed_at is null
         returning id`,
        [row.id, cleanUserId],
      );
      if (!burned.rows.length) {
        return { ok: false, error: "This one-time access code has already been used." };
      }

      if (cleanUserId) {
        await txSql(
          `insert into rmv_video_access_grants (id, video_id, user_id, code_id)
           values ($1,$2,$3,$4)
           on conflict (video_id, user_id) do update set code_id = excluded.code_id, granted_at = now()`,
          [createId("vag"), videoId, cleanUserId, row.id],
        );
      }

      return { ok: true, codeId: row.id };
    });
  }

  const db = getStore();
  const row = (db.videoAccessCodes || []).find(
    (c) => c.video_id === videoId && c.code_hash === codeHash,
  );
  if (!row) return { ok: false, error: "Invalid access code for this video." };
  if (row.redeemed_at) {
    return { ok: false, error: "This one-time access code has already been used." };
  }
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return { ok: false, error: "This access code has expired." };
  }
  if (row.recipient_user_id) {
    if (!cleanUserId) {
      return {
        ok: false,
        status: 401,
        error: "Sign in to redeem this personal invite code.",
      };
    }
    if (row.recipient_user_id !== cleanUserId) {
      return {
        ok: false,
        status: 403,
        error: "This invite code was issued for another account.",
      };
    }
  }

  row.redeemed_at = new Date().toISOString();
  row.redeemed_by_user_id = cleanUserId;
  if (cleanUserId) {
    const existing = db.videoAccessGrants.find(
      (g) => g.video_id === videoId && g.user_id === cleanUserId,
    );
    if (existing) {
      existing.code_id = row.id;
      existing.granted_at = new Date().toISOString();
    } else {
      db.videoAccessGrants.push({
        id: createId("vag"),
        video_id: videoId,
        user_id: cleanUserId,
        code_id: row.id,
        granted_at: new Date().toISOString(),
      });
    }
  }
  return { ok: true, codeId: row.id };
}

export async function hasUserVideoAccessGrant({ videoId, userId }) {
  if (!videoId || !userId) return false;
  if (hasDatabase()) {
    const res = await sql(
      "select id from rmv_video_access_grants where video_id = $1 and user_id = $2 limit 1",
      [videoId, userId],
    );
    return res.rows.length > 0;
  }
  return (getStore().videoAccessGrants || []).some(
    (g) => g.video_id === videoId && g.user_id === userId,
  );
}
