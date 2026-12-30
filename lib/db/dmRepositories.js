import { hasDatabase, sql, withTransaction } from "./client.js";
import { createId, getStore } from "./memoryStore.js";
import { getUserById, getVideoById, getVideoForUser } from "./repositories.js";
import { publicReviewerHandle } from "../api/validation.js";
import { createVideoAccessCodes } from "./privateAccessRepositories.js";
import { hashAccessCode } from "../rmv/accessCodes.js";

function escapeLikePattern(raw) {
  return String(raw || "").replace(/[\\%_]/g, "\\$&");
}

function isGuestUser(user) {
  const pid = String(user?.privy_user_id || user?.privyUserId || "");
  return pid.startsWith("guest:");
}

function buildVideoInvitePath(videoId, code = "") {
  if (!videoId) return "";
  return `/videos/${encodeURIComponent(videoId)}${code ? `#code=${encodeURIComponent(code)}` : ""}`;
}

/**
 * Lists anonymized community members (prior reviewers on your videos + public profiles)
 * that a signed-in user can start a direct message or private video invite with.
 * Guest email commenters (`guest:*`) are always excluded.
 */
export async function listMessageableUsers({ currentUserId, search = "", limit = 30 }) {
  const n = Math.max(1, Math.min(60, Number(limit) || 30));
  const q = String(search || "").trim().toLowerCase().slice(0, 80);

  if (hasDatabase()) {
    if (q) {
      const pattern = `%${escapeLikePattern(q)}%`;
      const res = await sql(
        `with prior_reviewers as (
           select distinct r.reviewer_user_id as user_id
           from rmv_review_requests rr
           join rmv_reviews r on r.request_id = rr.id
           where rr.user_id = $1 and r.reviewer_user_id <> $1
           limit 200
         )
         select u.id,
                coalesce(u.display_name, '') as display_name,
                coalesce(p.specialties, '') as specialties,
                coalesce(p.bio, '') as bio,
                coalesce(p.reviews_completed, 0) as reviews_completed,
                (pr.user_id is not null) as reviewed_my_video
         from rmv_users u
         left join rmv_reviewer_profiles p on p.user_id = u.id
         left join prior_reviewers pr on pr.user_id = u.id
         where u.id <> $1
           and coalesce(u.privy_user_id, '') not like 'guest:%'
           and (
             coalesce(u.display_name, '') ilike $2 escape '\\'
             or coalesce(p.specialties, '') ilike $2 escape '\\'
             or coalesce(p.bio, '') ilike $2 escape '\\'
             or ('reviewer_' || right(u.id, 6)) ilike $2 escape '\\'
           )
         order by reviewed_my_video desc, reviews_completed desc, u.created_at desc
         limit $3`,
        [currentUserId, pattern, n],
      );
      return res.rows.map((row) => ({
        userId: row.id,
        handle: publicReviewerHandle(row.id, "", row.display_name),
        specialties: row.specialties || "",
        bio: row.bio || "",
        reviewsCompleted: Number(row.reviews_completed || 0),
        reviewedMyVideo: Boolean(row.reviewed_my_video),
      }));
    }

    // Indexed candidate pool when no search query: prior reviewers + top profiles + recent non-guest users
    const res = await sql(
      `with prior_reviewers as (
         select distinct r.reviewer_user_id as user_id
         from rmv_review_requests rr
         join rmv_reviews r on r.request_id = rr.id
         join rmv_users ru on ru.id = r.reviewer_user_id
         where rr.user_id = $1
           and r.reviewer_user_id <> $1
           and coalesce(ru.privy_user_id, '') not like 'guest:%'
         limit 100
       ),
       top_profiles as (
         select p.user_id
         from rmv_reviewer_profiles p
         join rmv_users pu on pu.id = p.user_id
         where p.user_id <> $1
           and coalesce(pu.privy_user_id, '') not like 'guest:%'
         order by p.reviews_completed desc, p.credibility_score desc nulls last
         limit 150
       ),
       recent_users as (
         select u.id as user_id
         from rmv_users u
         where u.id <> $1
           and coalesce(u.privy_user_id, '') not like 'guest:%'
         order by u.created_at desc
         limit 100
       ),
       candidate_ids as (
         select user_id from prior_reviewers
         union
         select user_id from top_profiles
         union
         select user_id from recent_users
       )
       select u.id,
              coalesce(u.display_name, '') as display_name,
              coalesce(p.specialties, '') as specialties,
              coalesce(p.bio, '') as bio,
              coalesce(p.reviews_completed, 0) as reviews_completed,
              (pr.user_id is not null) as reviewed_my_video
       from candidate_ids c
       join rmv_users u on u.id = c.user_id
       left join prior_reviewers pr on pr.user_id = u.id
       left join rmv_reviewer_profiles p on p.user_id = u.id
       where u.id <> $1
         and coalesce(u.privy_user_id, '') not like 'guest:%'
       order by reviewed_my_video desc, reviews_completed desc, u.created_at desc
       limit $2`,
      [currentUserId, n],
    );
    return res.rows.map((row) => ({
      userId: row.id,
      handle: publicReviewerHandle(row.id, "", row.display_name),
      specialties: row.specialties || "",
      bio: row.bio || "",
      reviewsCompleted: Number(row.reviews_completed || 0),
      reviewedMyVideo: Boolean(row.reviewed_my_video),
    }));
  }

  const db = getStore();
  const myRequestIds = new Set(
    db.reviewRequests.filter((r) => r.userId === currentUserId).map((r) => r.id),
  );
  const myReviewerIds = new Set(
    db.reviews.filter((r) => myRequestIds.has(r.requestId)).map((r) => r.reviewerUserId),
  );

  return db.users
    .filter((u) => u.id !== currentUserId && !isGuestUser(u))
    .map((u) => {
      const prof = db.reviewerProfiles.find((p) => p.userId === u.id);
      return {
        userId: u.id,
        handle: publicReviewerHandle(u.id, "", u.display_name || u.displayName || ""),
        specialties: prof?.specialties || "",
        bio: prof?.bio || "",
        reviewsCompleted: Number(prof?.reviewsCompleted || prof?.reviews_completed || 0),
        reviewedMyVideo: myReviewerIds.has(u.id),
      };
    })
    .filter((u) => {
      if (!q) return true;
      return (
        u.handle.toLowerCase().includes(q) ||
        u.specialties.toLowerCase().includes(q) ||
        u.bio.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => Number(b.reviewedMyVideo) - Number(a.reviewedMyVideo) || b.reviewsCompleted - a.reviewsCompleted)
    .slice(0, n);
}

export async function getOrCreateDmThread({ userId, peerUserId }) {
  const peer = String(peerUserId || "").trim();
  if (!peer || peer === userId) {
    return { ok: false, error: "Choose another user to message." };
  }

  if (hasDatabase()) {
    const peerRes = await sql(
      `select id from rmv_users
       where id = $1 and coalesce(privy_user_id, '') not like 'guest:%'
       limit 1`,
      [peer],
    );
    if (!peerRes.rows[0]) return { ok: false, error: "Recipient user not found." };

    const findExisting = () =>
      sql(
        `select * from rmv_chat_threads
         where ((user_a = $1 and user_b = $2) or (user_a = $2 and user_b = $1))
           and coalesce(review_request_id, '') = ''
         order by created_at asc
         limit 1`,
        [userId, peer],
      );

    const existing = await findExisting();
    if (existing.rows[0]) return { ok: true, thread: existing.rows[0] };

    const id = createId("cht");
    try {
      const ins = await sql(
        `insert into rmv_chat_threads (id, user_a, user_b, review_request_id, updated_at)
         values ($1,$2,$3,'', now())
         returning *`,
        [id, userId, peer],
      );
      return { ok: true, thread: ins.rows[0] };
    } catch (e) {
      if (String(e?.code) === "23505") {
        const raced = await findExisting();
        if (raced.rows[0]) return { ok: true, thread: raced.rows[0] };
      }
      throw e;
    }
  }

  const db = getStore();
  if (!db.users.some((u) => u.id === peer && !isGuestUser(u))) {
    return { ok: false, error: "Recipient user not found." };
  }
  let thread = db.chatThreads.find(
    (t) =>
      ((t.userA === userId && t.userB === peer) || (t.userA === peer && t.userB === userId)) &&
      !(t.reviewRequestId || ""),
  );
  if (thread) return { ok: true, thread };

  thread = {
    id: createId("cht"),
    userA: userId,
    userB: peer,
    user_a: userId,
    user_b: peer,
    reviewRequestId: "",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  db.chatThreads.push(thread);
  return { ok: true, thread };
}

export async function listUserDmThreads(userId) {
  if (hasDatabase()) {
    const res = await sql(
      `select t.id, t.user_a, t.user_b, t.created_at,
              coalesce(t.updated_at, t.created_at) as updated_at,
              coalesce(ua.display_name, '') as user_a_display_name,
              coalesce(ub.display_name, '') as user_b_display_name,
              lm.body as last_body,
              lm.invite_video_id as last_invite_video_id,
              lm.created_at as last_message_at,
              coalesce(mc.message_count, 0)::int as message_count
       from rmv_chat_threads t
       left join rmv_users ua on ua.id = t.user_a
       left join rmv_users ub on ub.id = t.user_b
       left join lateral (
         select m.body, m.invite_video_id, m.created_at
         from rmv_chat_messages m
         where m.thread_id = t.id
         order by m.created_at desc
         limit 1
       ) lm on true
       left join lateral (
         select count(*)::int as message_count
         from rmv_chat_messages m
         where m.thread_id = t.id
       ) mc on true
       where t.user_a = $1 or t.user_b = $1
       order by coalesce(lm.created_at, t.updated_at, t.created_at) desc
       limit 80`,
      [userId],
    );
    return res.rows.map((row) => {
      const peerId = row.user_a === userId ? row.user_b : row.user_a;
      const peerDisplayName =
        row.user_a === userId ? row.user_b_display_name : row.user_a_display_name;
      return {
        id: row.id,
        peerUserId: peerId,
        peerHandle: publicReviewerHandle(peerId, "", peerDisplayName),
        lastMessage:
          row.last_body ||
          (row.last_invite_video_id ? "Sent a private video invite" : ""),
        lastMessageAt: row.last_message_at || row.updated_at || row.created_at,
        messageCount: Number(row.message_count || 0),
        createdAt: row.created_at,
      };
    });
  }

  const db = getStore();
  return db.chatThreads
    .filter((t) => (t.userA || t.user_a) === userId || (t.userB || t.user_b) === userId)
    .map((t) => {
      const userA = t.userA || t.user_a;
      const userB = t.userB || t.user_b;
      const peerId = userA === userId ? userB : userA;
      const peerUser = db.users.find((u) => u.id === peerId);
      const msgs = db.chatMessages.filter((m) => (m.threadId || m.thread_id) === t.id);
      const last = msgs[msgs.length - 1] || null;
      return {
        id: t.id,
        peerUserId: peerId,
        peerHandle: publicReviewerHandle(
          peerId,
          "",
          peerUser?.display_name || peerUser?.displayName || "",
        ),
        lastMessage: last?.body || (last?.invite_video_id ? "Sent a private video invite" : ""),
        lastMessageAt: last?.created_at || t.updated_at || t.created_at,
        messageCount: msgs.length,
        createdAt: t.created_at,
      };
    })
    .sort((a, b) => (String(a.lastMessageAt) < String(b.lastMessageAt) ? 1 : -1))
    .slice(0, 80);
}

async function getThreadForMember(threadId, userId) {
  if (hasDatabase()) {
    const res = await sql("select * from rmv_chat_threads where id = $1 limit 1", [threadId]);
    const t = res.rows[0];
    if (!t || (t.user_a !== userId && t.user_b !== userId)) return null;
    return t;
  }
  const t = getStore().chatThreads.find((x) => x.id === threadId);
  if (!t) return null;
  const userA = t.userA || t.user_a;
  const userB = t.userB || t.user_b;
  if (userA !== userId && userB !== userId) return null;
  return t;
}

async function resolveActiveInviteCodeHashes(rows) {
  const hashes = Array.from(
    new Set(
      rows
        .map((m) => (m.invite_code ? hashAccessCode(m.invite_code) : ""))
        .filter(Boolean),
    ),
  );
  const active = new Set();
  if (!hashes.length) return active;

  if (hasDatabase()) {
    const res = await sql(
      `select code_hash
       from rmv_video_access_codes
       where code_hash = any($1::text[])
         and redeemed_at is null
         and revoked_at is null
         and (expires_at is null or expires_at > now())`,
      [hashes],
    );
    for (const r of res.rows) active.add(r.code_hash);
    return active;
  }

  const nowMs = Date.now();
  const hashSet = new Set(hashes);
  for (const c of getStore().videoAccessCodes || []) {
    if (!hashSet.has(c.code_hash)) continue;
    if (c.redeemed_at || c.revoked_at) continue;
    if (c.expires_at && new Date(c.expires_at).getTime() <= nowMs) continue;
    active.add(c.code_hash);
  }
  return active;
}

export async function listDmMessages({ threadId, userId }) {
  const thread = await getThreadForMember(threadId, userId);
  if (!thread) return null;

  const userA = thread.user_a || thread.userA;
  const userB = thread.user_b || thread.userB;
  const peerUserId = userA === userId ? userB : userA;

  let rows;
  if (hasDatabase()) {
    const res = await sql(
      `select m.id, m.thread_id, m.from_user_id, m.body,
              coalesce(m.invite_video_id, '') as invite_video_id,
              coalesce(m.invite_code, '') as invite_code,
              m.created_at,
              v.title as invite_video_title,
              coalesce(v.visibility, case when v.is_public then 'public' else 'private' end) as invite_video_visibility
       from rmv_chat_messages m
       left join rmv_videos v on v.id = m.invite_video_id
       where m.thread_id = $1
       order by m.created_at desc
       limit 500`,
      [threadId],
    );
    rows = res.rows.reverse();
  } else {
    rows = await Promise.all(
      getStore()
        .chatMessages.filter((m) => (m.threadId || m.thread_id) === threadId)
        .slice(-500)
        .map(async (m) => {
          const vid = m.invite_video_id ? await getVideoById(m.invite_video_id) : null;
          return {
            id: m.id,
            thread_id: m.threadId || m.thread_id,
            from_user_id: m.fromUserId || m.from_user_id,
            body: m.body,
            invite_video_id: m.invite_video_id || "",
            invite_code: m.invite_code || "",
            invite_video_title: vid?.title || "",
            invite_video_visibility: vid?.visibility || (vid?.is_public || vid?.isPublic ? "public" : "private"),
            created_at: m.created_at,
          };
        }),
    );
  }

  const [meUser, peerUser, activeCodeHashes] = await Promise.all([
    getUserById(userId),
    getUserById(peerUserId),
    resolveActiveInviteCodeHashes(rows),
  ]);
  const handleById = new Map([
    [userId, publicReviewerHandle(userId, "", meUser?.display_name || meUser?.displayName || "")],
    [
      peerUserId,
      publicReviewerHandle(peerUserId, "", peerUser?.display_name || peerUser?.displayName || ""),
    ],
  ]);

  return {
    thread: {
      id: thread.id,
      peerUserId,
      peerHandle: handleById.get(peerUserId) || publicReviewerHandle(peerUserId),
    },
    messages: rows.map((m) => {
      const vidId = m.invite_video_id || "";
      const rawCode = m.invite_code || "";
      // Redact invite code once redeemed, revoked, or expired so plaintext codes aren't exposed indefinitely
      const activeCode =
        rawCode && activeCodeHashes.has(hashAccessCode(rawCode)) ? rawCode : "";
      const invitePath = buildVideoInvitePath(vidId, activeCode);
      return {
        id: m.id,
        fromUserId: m.from_user_id,
        fromHandle: handleById.get(m.from_user_id) || publicReviewerHandle(m.from_user_id),
        isMine: m.from_user_id === userId,
        body: m.body,
        invite: vidId
          ? {
              videoId: vidId,
              title: m.invite_video_title || "Private video",
              visibility: m.invite_video_visibility || "private",
              accessCode: activeCode,
              path: invitePath,
            }
          : null,
        createdAt: m.created_at,
      };
    }),
  };
}

/**
 * Sends a direct message inside a thread, optionally attaching a video invite.
 * Directly grants `rmv_video_access_grants` to `peerUserId` for private/code-gated invites
 * and optionally mints a recipient-locked one-time access code when requested.
 */
export async function sendDmMessage({
  threadId,
  fromUserId,
  body = "",
  inviteVideoId = "",
  generateOneTimeCode = false,
}) {
  const thread = await getThreadForMember(threadId, fromUserId);
  if (!thread) return { ok: false, error: "Conversation not found.", status: 404 };

  const userA = thread.user_a || thread.userA;
  const userB = thread.user_b || thread.userB;
  const peerUserId = userA === fromUserId ? userB : userA;

  let cleanVideoId = String(inviteVideoId || "").trim();
  let invitedVideoTitle = "";
  let isCodeGatedVideo = false;
  let shouldMintCode = false;

  if (cleanVideoId) {
    const owned = await getVideoForUser(cleanVideoId, fromUserId);
    if (!owned) {
      return { ok: false, error: "You can only attach invites for videos you own.", status: 403 };
    }
    invitedVideoTitle = owned.title || "Private video";
    isCodeGatedVideo = Boolean(owned.require_access_code ?? owned.requireAccessCode);
    shouldMintCode = Boolean(generateOneTimeCode);
  } else {
    cleanVideoId = "";
  }

  const grantDirectAccess = Boolean(cleanVideoId && (isCodeGatedVideo || shouldMintCode));

  let text = String(body || "").trim().slice(0, 4000);
  if (!text && cleanVideoId) {
    text = shouldMintCode
      ? `You're invited to review "${invitedVideoTitle}" privately. Use your one-time access code below.`
      : grantDirectAccess
        ? `You're invited to review "${invitedVideoTitle}" privately. Private access has been granted to your account.`
        : `You're invited to watch and comment on "${invitedVideoTitle}".`;
  }
  if (!text) {
    return { ok: false, error: "Enter a message or attach a video invite.", status: 400 };
  }

  const id = createId("chm");
  const nowIso = new Date().toISOString();
  let inviteCode = "";

  if (hasDatabase()) {
    const txResult = await withTransaction(async (txSql) => {
      let generatedCode = "";
      let createdCodeId = null;
      if (cleanVideoId && shouldMintCode) {
        const created = await createVideoAccessCodes({
          videoId: cleanVideoId,
          creatorUserId: fromUserId,
          count: 1,
          label: `DM invite → ${publicReviewerHandle(peerUserId)}`,
          recipientUserId: peerUserId,
          txSql,
        });
        if (!created.ok || !created.codes?.[0]?.code) {
          return {
            ok: false,
            error: created.error || "Could not generate invite access code.",
            status: 400,
          };
        }
        generatedCode = created.codes[0].code;
        createdCodeId = created.codes[0].id;
      }

      if (grantDirectAccess) {
        await txSql(
          `insert into rmv_video_access_grants (id, video_id, user_id, code_id)
           values ($1,$2,$3,$4)
           on conflict (video_id, user_id) do update
             set code_id = coalesce(excluded.code_id, rmv_video_access_grants.code_id),
                 granted_at = now()`,
          [createId("vag"), cleanVideoId, peerUserId, createdCodeId],
        );
      }

      await txSql(
        `insert into rmv_chat_messages (id, thread_id, from_user_id, body, invite_video_id, invite_code)
         values ($1,$2,$3,$4,$5,$6)`,
        [id, threadId, fromUserId, text, cleanVideoId, generatedCode],
      );
      await txSql("update rmv_chat_threads set updated_at = now() where id = $1", [threadId]);
      return { ok: true, inviteCode: generatedCode };
    });

    if (!txResult.ok) {
      return txResult;
    }
    inviteCode = txResult.inviteCode;
  } else {
    const db = getStore();
    let createdCodeId = "";
    let createdGrantId = "";
    try {
      if (cleanVideoId && shouldMintCode) {
        const created = await createVideoAccessCodes({
          videoId: cleanVideoId,
          creatorUserId: fromUserId,
          count: 1,
          label: `DM invite → ${publicReviewerHandle(peerUserId)}`,
          recipientUserId: peerUserId,
        });
        if (!created.ok || !created.codes?.[0]?.code) {
          return {
            ok: false,
            error: created.error || "Could not generate invite access code.",
            status: 400,
          };
        }
        inviteCode = created.codes[0].code;
        createdCodeId = created.codes[0].id;
      }

      if (grantDirectAccess) {
        db.videoAccessGrants = db.videoAccessGrants || [];
        const existingGrant = db.videoAccessGrants.find(
          (g) => g.video_id === cleanVideoId && g.user_id === peerUserId,
        );
        if (existingGrant) {
          if (createdCodeId) existingGrant.code_id = createdCodeId;
          existingGrant.granted_at = nowIso;
        } else {
          createdGrantId = createId("vag");
          db.videoAccessGrants.push({
            id: createdGrantId,
            video_id: cleanVideoId,
            user_id: peerUserId,
            code_id: createdCodeId || null,
            granted_at: nowIso,
          });
        }
      }

      db.chatMessages.push({
        id,
        threadId,
        thread_id: threadId,
        fromUserId,
        from_user_id: fromUserId,
        body: text,
        invite_video_id: cleanVideoId,
        invite_code: inviteCode,
        created_at: nowIso,
      });
      thread.updated_at = nowIso;
    } catch (err) {
      if (createdCodeId) {
        const idx = (db.videoAccessCodes || []).findIndex((c) => c.id === createdCodeId);
        if (idx >= 0) db.videoAccessCodes.splice(idx, 1);
      }
      if (createdGrantId) {
        const gIdx = (db.videoAccessGrants || []).findIndex((g) => g.id === createdGrantId);
        if (gIdx >= 0) db.videoAccessGrants.splice(gIdx, 1);
      }
      throw err;
    }
  }

  return {
    ok: true,
    message: {
      id,
      fromUserId,
      fromHandle: publicReviewerHandle(fromUserId),
      isMine: true,
      body: text,
      invite: cleanVideoId
        ? {
            videoId: cleanVideoId,
            title: invitedVideoTitle,
            accessCode: inviteCode,
            path: buildVideoInvitePath(cleanVideoId, inviteCode),
          }
        : null,
      createdAt: nowIso,
    },
  };
}
