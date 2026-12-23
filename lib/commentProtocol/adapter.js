import {
  CommentProtocolClient,
  attachSignature,
  buildSignatureMessageAsync,
  buildUnsignedCommentAsync,
  clearWebDelegatedSession,
  computeTargetHashAsync,
  getOrCreateWebDelegatedSession,
  recordWatchdogPost,
  sha256HexAsync,
  signWebCommentPayload,
  signWebVotePayload,
  verifyCommentTreeLocally,
} from "@commentzrus/protocol-sdk/browser";
import {
  flattenProtocolRoots,
  getCommentProtocolApiBase,
  getRmvAppId,
  isValidCommentId,
  loadCustomIndexerOrigin,
  safeArweaveUrl,
} from "./constants.js";
import { reviewRequestThreadTarget } from "./target.js";

const DELEGATED_SESSION_FETCH_TIMEOUT_MS = 8_000;

function fetchWithTimeout(url, init = {}) {
  if (init?.signal) {
    return globalThis.fetch(url, init);
  }
  const signal =
    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(DELEGATED_SESSION_FETCH_TIMEOUT_MS)
      : undefined;
  return globalThis.fetch(url, signal ? { ...init, signal } : init);
}

function createProtocolClient({ forRead = false } = {}) {
  const customRead = forRead ? loadCustomIndexerOrigin() : null;
  const baseUrl = customRead || getCommentProtocolApiBase();
  return new CommentProtocolClient(baseUrl, getRmvAppId(), { allowInsecureHttp: false });
}

function attachSafeArweaveUrls(nodes) {
  if (!Array.isArray(nodes)) return [];
  return nodes.map((node) => {
    const arweaveUrl = safeArweaveUrl(node.arweaveTxId, node.arweaveUrl);
    return {
      ...node,
      arweaveUrl: arweaveUrl || null,
      replies: Array.isArray(node.replies) ? attachSafeArweaveUrls(node.replies) : [],
    };
  });
}

export async function verifyProtocolTreeLocally(nodes, options) {
  const verified = await verifyCommentTreeLocally(Array.isArray(nodes) ? nodes : [], options);
  return attachSafeArweaveUrls(verified);
}

export async function fetchReviewRequestComments(requestId, opts = {}) {
  if (!requestId) return [];
  const tree = await fetchReviewRequestThread(requestId, opts);
  return flattenProtocolRoots(tree);
}

export async function fetchTargetThread(targetUrl, opts = {}) {
  if (!targetUrl) return [];
  const targetHash = await computeTargetHashAsync("url", targetUrl);
  const appId = opts.appId || getRmvAppId();
  const raw = await createProtocolClient({ forRead: true }).fetchThread(targetHash, appId);
  return verifyProtocolTreeLocally(raw, { expectedTargetHash: targetHash, appId });
}

export async function fetchReviewRequestThread(requestId, opts = {}) {
  if (!requestId) return [];
  const target = reviewRequestThreadTarget(requestId);
  const targetHash = await computeTargetHashAsync(target.type, target.id);
  const appId = opts.appId || getRmvAppId();
  const raw = await createProtocolClient({ forRead: true }).fetchThread(targetHash, appId);
  return verifyProtocolTreeLocally(raw, { expectedTargetHash: targetHash, appId });
}

/**
 * Posts a cryptographically signed Comment Protocol v1 comment/reply.
 *
 * Primary path (zero wallet popups on Phantom/Solflare/Privy):
 *   Mints or reuses an ephemeral Ed25519 delegated session key bound to `ownerId`
 *   via `@commentzrus/protocol-sdk/browser`, retrying once on HTTP 401.
 * Fallback path:
 *   Signs directly with `input.signMessage` and `input.walletAddress`.
 *
 * Also caches the signed comment in the SDK Watchdog store for 1-click L1 Force-Include recovery.
 */
export async function postReviewRequestComment(input) {
  const target = input.target || reviewRequestThreadTarget(input.requestId);
  const cleanParentId =
    input.parentId && isValidCommentId(input.parentId) ? input.parentId.trim() : null;
  const tokenProvider =
    typeof input.getAccessToken === "function"
      ? input.getAccessToken
      : async () => input.accessToken || null;
  const client = createProtocolClient({ forRead: false });
  const baseUrl = getCommentProtocolApiBase();

  let signed = null;
  let posted = null;

  if (input.ownerId && (input.accessToken || typeof input.getAccessToken === "function")) {
    const attemptSessionPost = async () => {
      const session = await getOrCreateWebDelegatedSession(tokenProvider, input.ownerId, {
        baseUrl,
        fetchImpl: fetchWithTimeout,
      });
      if (!session) return false;
      const candidateSigned = await signWebCommentPayload({
        session,
        target,
        body: input.body,
        parent: cleanParentId,
        client: "ratemyvideo-web",
      });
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
    const unsigned = await buildUnsignedCommentAsync({
      author: input.walletAddress,
      target,
      body: input.body,
      parent: cleanParentId,
      client: "ratemyvideo-web",
    });
    const message = await buildSignatureMessageAsync(unsigned);
    const signature = await input.signMessage(message, input.walletAddress);
    signed = attachSignature(unsigned, signature);
    const fallbackToken = String(
      (await tokenProvider().catch(() => null)) || input.accessToken || "",
    ).trim();
    if (!fallbackToken) {
      throw new Error("Session expired. Please sign in again to post.");
    }
    posted = await client.postComment({
      comment: signed,
      parentId: cleanParentId,
      accessToken: fallbackToken,
    });
  }

  // Cache locally for Watchdog + 1-click Solana L1 Force-Include Escape Hatch
  if (posted?.id && signed) {
    void recordWatchdogPost({
      id: posted.id,
      targetHash: posted.targetHash || signed.target_hash,
      pageUrl: target.id,
      itemId: input.requestId || "",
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
  const client = createProtocolClient({ forRead: false });
  const baseUrl = getCommentProtocolApiBase();

  let cid = String(opts?.cid || "").trim();
  if (!cid && ownerId) {
    const node = await createProtocolClient({ forRead: true })
      .fetchComment(commentId)
      .catch(() => null);
    cid = String(node?.cid || "").trim();
  }

  if (cid && ownerId) {
    const commentCidHash = await sha256HexAsync(cid);
    const attemptSignedVote = async () => {
      const session = await getOrCreateWebDelegatedSession(tokenProvider, ownerId, {
        baseUrl,
        fetchImpl: fetchWithTimeout,
      });
      if (!session) return false;
      const signedVote = signWebVotePayload({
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

  const fallbackToken = String(
    (await tokenProvider().catch(() => null)) || accessToken || "",
  ).trim();
  if (!fallbackToken) {
    throw new Error("Sign in to vote on Comment Protocol comments.");
  }
  await client.voteComment(commentId, voteType, fallbackToken);
}

export async function fetchCommentProof(commentId) {
  if (!isValidCommentId(commentId)) return null;
  try {
    return await createProtocolClient({ forRead: true }).fetchCommentProof(commentId);
  } catch {
    return null;
  }
}

export async function prepareForceIncludeComment({ comment, feePayer = null }) {
  return createProtocolClient({ forRead: false }).prepareForceInclude({
    kind: "comment",
    comment,
    appId: getRmvAppId(),
    feePayer,
  });
}

export async function ingestForceIncludeTx(txSignature) {
  return createProtocolClient({ forRead: false }).ingestForceInclude(txSignature);
}

export { clearWebDelegatedSession };
