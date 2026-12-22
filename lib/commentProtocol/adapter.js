import {
  attachSignature,
  buildSignatureMessageAsync,
  buildUnsignedComment,
} from "./canonical-comment.js";
import {
  CommentProtocolClient,
  flattenProtocolRoots,
  getRmvAppId,
  isValidCommentId,
} from "./constants.js";
import {
  recordWatchdogPost,
  verifyProtocolTreeLocally,
} from "./lightVerifier.js";
import {
  computeTargetHash,
  reviewRequestThreadTarget,
  sha256Hex,
} from "./target.js";
import {
  clearWebDelegatedSession,
  getOrCreateWebDelegatedSession,
  signWebSessionMessage,
  signWebVotePayload,
} from "./webSessionKey.js";

const client = new CommentProtocolClient();

export async function fetchReviewRequestComments(requestId, opts = {}) {
  if (!requestId) return [];
  const tree = await fetchReviewRequestThread(requestId, opts);
  return flattenProtocolRoots(tree);
}

export async function fetchTargetThread(targetUrl, opts = {}) {
  if (!targetUrl) return [];
  const targetHash = await computeTargetHash("url", targetUrl);
  const raw = await client.fetchThread(targetHash, opts.appId || getRmvAppId(), {
    sort: opts.sort,
    filter: opts.filter,
  });
  return verifyProtocolTreeLocally(raw);
}

export async function fetchReviewRequestThread(requestId, opts = {}) {
  if (!requestId) return [];
  const target = reviewRequestThreadTarget(requestId);
  const targetHash = await computeTargetHash(target.type, target.id);
  const raw = await client.fetchThread(targetHash, opts.appId || getRmvAppId(), {
    sort: opts.sort,
    filter: opts.filter,
  });
  return verifyProtocolTreeLocally(raw);
}

/**
 * Posts a cryptographically signed Comment Protocol v1 comment/reply.
 *
 * Primary path (zero wallet popups on Phantom/Solflare/Privy):
 *   Mints or reuses an ephemeral Ed25519 delegated session key bound to `ownerId`
 *   and signs silently in memory, retrying once on HTTP 401.
 * Fallback path:
 *   Signs directly with `input.signMessage` and `input.walletAddress`.
 *
 * Also caches the signed comment in the local Watchdog store for 1-click L1 Force-Include recovery.
 */
export async function postReviewRequestComment(input) {
  const target = input.target || reviewRequestThreadTarget(input.requestId);
  const cleanParentId =
    input.parentId && isValidCommentId(input.parentId) ? input.parentId.trim() : null;
  const tokenProvider =
    typeof input.getAccessToken === "function"
      ? input.getAccessToken
      : async () => input.accessToken || null;

  let signed = null;
  let posted = null;

  if (input.ownerId && (input.accessToken || typeof input.getAccessToken === "function")) {
    const attemptSessionPost = async () => {
      const session = await getOrCreateWebDelegatedSession(tokenProvider, input.ownerId);
      if (!session) return false;
      const unsigned = await buildUnsignedComment({
        author: session.pubkey,
        target,
        body: input.body,
        parent: cleanParentId,
        client: "ratemyvideo-web",
      });
      const message = await buildSignatureMessageAsync(unsigned);
      const signature = await signWebSessionMessage(session, message);
      const candidateSigned = attachSignature(unsigned, signature);
      const candidatePosted = await client.postComment({
        comment: candidateSigned,
        parentId: cleanParentId,
        accessToken: session.sessionToken,
      });
      signed = candidateSigned;
      posted = candidatePosted;
      return true;
    };

    try {
      await attemptSessionPost();
    } catch (err) {
      if (err?.status === 401) {
        clearWebDelegatedSession();
        await attemptSessionPost();
      } else {
        throw err;
      }
    }
  }

  // Fallback to direct wallet signing if delegated session minting is unavailable
  if (!signed || !posted) {
    if (!input.walletAddress || typeof input.signMessage !== "function") {
      throw new Error("Could not initialize signing session. Please sign in again.");
    }
    const unsigned = await buildUnsignedComment({
      author: input.walletAddress,
      target,
      body: input.body,
      parent: cleanParentId,
      client: "ratemyvideo-web",
    });
    const message = await buildSignatureMessageAsync(unsigned);
    const signature = await input.signMessage(message, input.walletAddress);
    signed = attachSignature(unsigned, signature);
    const fallbackToken = input.accessToken || (await tokenProvider().catch(() => null)) || "";
    posted = await client.postComment({
      comment: signed,
      parentId: cleanParentId,
      accessToken: fallbackToken,
    });
  }

  // Cache locally for Watchdog + 1-click Solana L1 Force-Include Escape Hatch
  if (posted?.id && signed) {
    recordWatchdogPost({
      id: posted.id,
      targetHash: posted.targetHash || signed.target_hash,
      targetUrl: target.id,
      requestId: input.requestId || "",
      bodyPreview: String(signed.body || "").slice(0, 140),
      postedAt: Date.now(),
      signedComment: signed,
    });
  }

  return posted;
}

/**
 * Casts an Option 3 ZK-verifiable Ed25519-signed vote via the delegated session key
 * (zero wallet popups, automatic 401 refresh + single retry), falling back to Privy Bearer token.
 */
export async function voteProtocolComment(commentId, isUpvote, accessToken, opts = {}) {
  const voteType = isUpvote ? "up" : "down";
  const value = isUpvote ? 1 : -1;
  const ownerId = opts?.ownerId || "";
  const tokenProvider =
    typeof opts?.getAccessToken === "function"
      ? opts.getAccessToken
      : async () => accessToken || null;

  let cid = String(opts?.cid || "").trim();
  if (!cid && ownerId) {
    const node = await client.fetchComment(commentId).catch(() => null);
    cid = String(node?.cid || "").trim();
  }

  if (cid && ownerId) {
    const commentCidHash = await sha256Hex(cid);
    const attemptSignedVote = async () => {
      const session = await getOrCreateWebDelegatedSession(tokenProvider, ownerId);
      if (!session) return false;
      const signedVote = await signWebVotePayload({
        session,
        commentId,
        commentCidHash,
        value,
        client: "ratemyvideo-web",
      });
      await client.voteComment(commentId, voteType, session.sessionToken, signedVote);
      return true;
    };

    try {
      const sentSigned = await attemptSignedVote();
      if (sentSigned) return;
    } catch (err) {
      if (err?.status === 401) {
        clearWebDelegatedSession();
        const retried = await attemptSignedVote();
        if (retried) return;
      } else {
        throw err;
      }
    }
  }

  const fallbackToken = accessToken || (await tokenProvider().catch(() => null)) || "";
  await client.voteComment(commentId, voteType, fallbackToken);
}

export async function fetchCommentProof(commentId) {
  if (!isValidCommentId(commentId)) return null;
  try {
    return await client.fetchCommentProof(commentId);
  } catch {
    return null;
  }
}

export async function prepareForceIncludeComment({ comment, feePayer = null }) {
  return client.prepareForceIncludeComment({
    comment,
    appId: getRmvAppId(),
    feePayer,
  });
}

export async function ingestForceIncludeTx(txSignature) {
  return client.ingestForceIncludeTx(txSignature);
}

export { client as protocolClient };
