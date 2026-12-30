"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { usePrivy } from "@privy-io/react-auth";
import {
  useSignMessage as useSolanaSignMessage,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import {
  computeTargetHashAsync,
  loadWatchdogPosts,
  verifyCommentLocally,
} from "@commentzrus/protocol-sdk/browser";
import {
  fetchCommentProof,
  fetchReviewRequestThread,
  fetchTargetThread,
  postReviewRequestComment,
  voteProtocolComment,
} from "@/lib/commentProtocol/adapter.js";
import { getRmvAppId, safeArweaveUrl } from "@/lib/commentProtocol/constants.js";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target.js";
import { signPrivySolanaMessage } from "@/lib/solana/privySolana.js";
import { ProtocolProofBadges, formatRelativeTime } from "@/components/ProtocolProofBadges";
import { useAuthMode } from "@/components/AuthModeContext";

const ForceIncludeWatchdogBar = dynamic(
  () => import("@/components/ForceIncludeWatchdogBar").then((m) => m.ForceIncludeWatchdogBar),
  { ssr: false },
);

function CommentNode({
  node,
  depth,
  target,
  canInteract,
  busyId,
  onReply,
  onUpvote,
  onSyncProof,
  reviewByProtocolId,
}) {
  const [inspecting, setInspecting] = useState(false);
  const [proofDetail, setProofDetail] = useState(null);
  const [proofErr, setProofErr] = useState("");

  const linked = reviewByProtocolId.get(node.id);
  const authorLabel =
    node.authorUsername ||
    (typeof node.authorWallet === "string" && node.authorWallet
      ? `${node.authorWallet.slice(0, 6)}…${node.authorWallet.slice(-4)}`
      : "anonymous");

  const nodeCommitTx =
    typeof node.commitTxSignature === "string" ? node.commitTxSignature.trim() : "";
  const linkedCommitTx = String(
    linked?.solanaCommitTx || linked?.solana_commit_tx || "",
  ).trim();
  const commitTx = nodeCommitTx || linkedCommitTx;
  const verifiedOnChain = Boolean(node.verifiedOnChain || commitTx);
  const commitmentStatus = String(
    node.commitmentStatus ||
      linked?.commitmentStatus ||
      linked?.commitment_status ||
      (commitTx ? "committed" : verifiedOnChain ? "verified" : ""),
  ).trim();
  const localVer = proofDetail?.localVerification || node.localVerification || null;
  const isTampered = localVer?.status === "tampered";
  const proofArweaveHref = proofDetail
    ? safeArweaveUrl(proofDetail.arweaveTxId, proofDetail.arweaveUrl)
    : null;

  async function toggleInspectProof() {
    if (proofDetail) {
      setProofDetail(null);
      setProofErr("");
      return;
    }
    setInspecting(true);
    setProofErr("");
    try {
      const fetched = await fetchCommentProof(node.id);
      if (!fetched) {
        setProofErr("Proof endpoint unavailable right now.");
        return;
      }
      const merged = {
        ...node,
        cidHash: fetched.cidHash || node.cidHash,
        merkleRoot: fetched.merkleRoot || node.merkleRoot,
        leafHash: fetched.leafHash || node.leafHash,
        leafIndex: typeof fetched.leafIndex === "number" ? fetched.leafIndex : node.leafIndex,
        merkleProof: Array.isArray(fetched.merkleProof) ? fetched.merkleProof : node.merkleProof,
        signature: fetched.signature || node.signature,
        nonce: fetched.nonce || node.nonce,
        client: fetched.client || node.client,
        signedCreatedAt: fetched.signedCreatedAt || node.signedCreatedAt,
        targetHash: fetched.targetHash || node.targetHash,
        arweaveTxId: fetched.arweaveTxId || node.arweaveTxId,
        source: fetched.source || node.source,
      };
      const expectedTargetHash = target?.id
        ? await computeTargetHashAsync(target.type || "url", target.id)
        : undefined;
      const localVerification = await verifyCommentLocally(merged, {
        ...(expectedTargetHash ? { expectedTargetHash } : {}),
        appId: getRmvAppId(),
      });
      setProofDetail({ ...fetched, localVerification });
    } catch (e) {
      setProofErr(e?.message || "Could not verify proof.");
    } finally {
      setInspecting(false);
    }
  }

  return (
    <li
      style={{
        marginLeft: Math.min(depth, 4) * 16,
        marginBottom: "0.75rem",
        padding: "0.75rem 0.9rem",
        borderRadius: 14,
        background: "rgba(255,255,255,0.88)",
        border:
          isTampered
            ? "1px solid rgba(220, 38, 38, 0.45)"
            : "1px solid rgba(112,155,180,0.22)",
      }}
    >
      <div
        className="muted"
        style={{
          marginBottom: 4,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
        }}
      >
        <strong style={{ color: "#0e2536" }}>{authorLabel}</strong>
        {node.createdAt ? <span>· {formatRelativeTime(node.createdAt)}</span> : null}
        {typeof node.score === "number" ? <span>· ▲ {node.score}</span> : null}
        {commitmentStatus ? <span>· {commitmentStatus}</span> : null}
        <ProtocolProofBadges
          node={node}
          linkedReview={linked}
          localVerification={localVer}
          fontSize="0.73rem"
        />
      </div>
      <div style={{ whiteSpace: "pre-wrap", color: "#142836" }}>{node.body}</div>
      <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
        {canInteract ? (
          <>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              disabled={busyId === node.id}
              onClick={() => onUpvote(node)}
              aria-label="Upvote comment"
            >
              ▲ Upvote
            </button>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => onReply(node.id)}
            >
              Reply
            </button>
            {linked?.id ? (
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                disabled={busyId === linked.id}
                onClick={() => onSyncProof(linked.id)}
              >
                {busyId === linked.id ? "Syncing…" : "Sync on-chain proof"}
              </button>
            ) : null}
          </>
        ) : null}
        {node.id ? (
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={inspecting}
            onClick={toggleInspectProof}
          >
            {inspecting ? "Verifying…" : proofDetail ? "Hide proof" : "Verify proof"}
          </button>
        ) : null}
      </div>
      {proofErr ? (
        <p className="muted" style={{ margin: "0.4rem 0 0", fontSize: "0.78rem", color: "#991b1b" }}>
          {proofErr}
        </p>
      ) : null}
      {proofDetail ? (
        <div
          style={{
            marginTop: 8,
            padding: "0.55rem 0.7rem",
            borderRadius: 10,
            background: "rgba(240, 249, 255, 0.85)",
            border: "1px solid rgba(14, 165, 233, 0.22)",
            fontSize: "0.76rem",
            color: "#1e3a4c",
          }}
        >
          <div>
            <strong>Light-client check:</strong> {proofDetail.localVerification?.summary}
          </div>
          {proofDetail.merkleRoot ? (
            <div>
              <strong>Merkle root:</strong> <code>{proofDetail.merkleRoot.slice(0, 18)}…</code>
              {typeof proofDetail.leafIndex === "number" ? ` (leaf #${proofDetail.leafIndex})` : ""}
            </div>
          ) : null}
          {proofArweaveHref ? (
            <div>
              <strong>Arweave DA:</strong>{" "}
              <a
                href={proofArweaveHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                {proofDetail.arweaveTxId || proofArweaveHref} ↗
              </a>
            </div>
          ) : null}
        </div>
      ) : null}
      {Array.isArray(node.replies) && node.replies.length > 0 ? (
        <ul style={{ listStyle: "none", paddingLeft: 0, marginTop: 8 }}>
          {node.replies.map((r) => (
            <CommentNode
              key={r.id}
              node={r}
              depth={depth + 1}
              target={target}
              canInteract={canInteract}
              busyId={busyId}
              onReply={onReply}
              onUpvote={onUpvote}
              onSyncProof={onSyncProof}
              reviewByProtocolId={reviewByProtocolId}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ThreadUnavailableBanner({ onRetry }) {
  return (
    <div
      role="status"
      style={{
        margin: "0.5rem 0 0.75rem",
        padding: "0.85rem 1rem",
        borderRadius: 14,
        border: "1px dashed rgba(14, 165, 233, 0.34)",
        background: "rgba(240, 249, 255, 0.8)",
      }}
    >
      <p style={{ margin: "0 0 0.3rem", fontWeight: 700, fontSize: "0.88rem", color: "#0e2536" }}>
        Comment Protocol thread is temporarily offline
      </p>
      <p className="muted" style={{ margin: "0 0 0.6rem", fontSize: "0.82rem" }}>
        Could not reach the Comment Protocol indexer right now. Any locally cached signed comments
        remain eligible for Solana L1 Force-Include above.
      </p>
      <button type="button" className="btn btn-sm btn-secondary" onClick={onRetry}>
        Retry sync
      </button>
    </div>
  );
}

function ProtocolThreadReadOnly({ requestId, videoId = "", reviews = [] }) {
  const [thread, setThread] = useState([]);
  const [threadState, setThreadState] = useState("loading"); // loading | ready | unavailable
  const [hasWatchdogPosts, setHasWatchdogPosts] = useState(false);
  const resolvedVideoId = useMemo(() => {
    if (videoId) return String(videoId).trim();
    for (const r of reviews) {
      const vid = r?.video_id || r?.videoId;
      if (vid) return String(vid).trim();
    }
    return "";
  }, [videoId, reviews]);
  const target = useMemo(
    () => (resolvedVideoId ? videoThreadTarget(resolvedVideoId) : reviewRequestThreadTarget(requestId)),
    [resolvedVideoId, requestId],
  );
  const reviewByProtocolId = useMemo(() => {
    const m = new Map();
    for (const r of reviews) {
      const pid = r.protocolCommentId || r.protocol_comment_id;
      if (pid) m.set(pid, r);
    }
    return m;
  }, [reviews]);

  const reload = useCallback(async () => {
    if (!requestId && !resolvedVideoId) return;
    setThreadState("loading");
    try {
      const tree = resolvedVideoId
        ? await fetchTargetThread(target.id)
        : await fetchReviewRequestThread(requestId);
      setThread(tree);
      setThreadState("ready");
    } catch {
      setThread([]);
      setThreadState("unavailable");
    }
  }, [requestId, resolvedVideoId, target.id]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    let cancelled = false;
    void loadWatchdogPosts()
      .then((posts) => {
        if (!cancelled && Array.isArray(posts) && posts.length > 0) {
          setHasWatchdogPosts(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [thread, threadState]);

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.82rem" }}>
        Canonical thread: <code>{target.id}</code>
      </p>
      {hasWatchdogPosts ? (
        <ForceIncludeWatchdogBar
          targetUrl={target.id}
          loadedComments={thread}
          threadLoaded={threadState === "ready"}
          threadUnavailable={threadState === "unavailable"}
          filterIsAll
          onIngested={() => void reload()}
        />
      ) : null}
      {threadState === "loading" ? (
        <p className="muted">Loading Comment Protocol thread…</p>
      ) : threadState === "unavailable" ? (
        <ThreadUnavailableBanner onRetry={() => void reload()} />
      ) : !thread.length ? (
        <p className="muted">No protocol comments yet.</p>
      ) : (
        <ul style={{ listStyle: "none", paddingLeft: 0 }}>
          {thread.map((node) => (
            <CommentNode
              key={node.id}
              node={node}
              depth={0}
              target={target}
              canInteract={false}
              busyId=""
              onReply={() => {}}
              onUpvote={() => {}}
              onSyncProof={() => {}}
              reviewByProtocolId={reviewByProtocolId}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ProtocolThreadInteractive({ requestId, videoId = "", reviews = [], allowInteract = true, onProofSynced }) {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { signMessage: signSolanaMessage } = useSolanaSignMessage();
  const { authRole, usesDedicatedCommenterPrivy, openCommenterLogin } = useAuthMode();
  const [thread, setThread] = useState([]);
  const [threadState, setThreadState] = useState("loading"); // loading | ready | unavailable
  const [hasWatchdogPosts, setHasWatchdogPosts] = useState(false);
  const [replyParent, setReplyParent] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");

  const resolvedVideoId = useMemo(() => {
    if (videoId) return String(videoId).trim();
    for (const r of reviews) {
      const vid = r?.video_id || r?.videoId;
      if (vid) return String(vid).trim();
    }
    return "";
  }, [videoId, reviews]);

  const target = useMemo(
    () => (resolvedVideoId ? videoThreadTarget(resolvedVideoId) : reviewRequestThreadTarget(requestId)),
    [resolvedVideoId, requestId],
  );

  const reviewByProtocolId = useMemo(() => {
    const m = new Map();
    for (const r of reviews) {
      const pid = r.protocolCommentId || r.protocol_comment_id;
      if (pid) m.set(pid, r);
    }
    return m;
  }, [reviews]);

  const load = useCallback(async () => {
    if (!requestId && !resolvedVideoId) return;
    setThreadState("loading");
    try {
      const tree = resolvedVideoId
        ? await fetchTargetThread(target.id)
        : await fetchReviewRequestThread(requestId);
      setThread(tree);
      setThreadState("ready");
    } catch {
      setThread([]);
      setThreadState("unavailable");
    }
  }, [requestId, resolvedVideoId, target.id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let cancelled = false;
    void loadWatchdogPosts()
      .then((posts) => {
        if (!cancelled && Array.isArray(posts) && posts.length > 0) {
          setHasWatchdogPosts(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [thread, threadState]);

  const canWriteProtocol = authRole === "commenter" || !usesDedicatedCommenterPrivy;
  const canInteract = Boolean(allowInteract && privy.authenticated && canWriteProtocol);
  const needsCommenterSwitch = Boolean(allowInteract && privy.authenticated && !canWriteProtocol);

  async function submitReply() {
    if (!canInteract) {
      setStatus("Sign in to post a reply.");
      return;
    }
    const cleanBody = replyBody.trim();
    if (!cleanBody) {
      setStatus("Enter a reply before posting.");
      return;
    }

    const solWallet = solanaWallets[0] || null;
    const solAddress = solWallet?.address || "";
    const ownerId = privy.user?.id || "";
    if (!ownerId && !solAddress) {
      setStatus("Sign in or connect a Solana wallet to sign replies.");
      return;
    }

    setSubmitting(true);
    setStatus("");
    try {
      const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
      const token = (await getAccessToken()) || "";
      await postReviewRequestComment({
        requestId,
        target,
        walletAddress: solAddress,
        ownerId,
        getAccessToken,
        body: cleanBody,
        parentId: replyParent || null,
        accessToken: token,
        signMessage: solWallet
          ? async (message, addr) => {
              if (solWallet.address !== addr) {
                throw new Error("Connected Solana wallet does not match signing address.");
              }
              return signPrivySolanaMessage({
                signMessage: signSolanaMessage,
                message,
                wallet: solWallet,
              });
            }
          : undefined,
      });
      setReplyBody("");
      setReplyParent("");
      setStatus("Reply signed & posted to Comment Protocol.");
      await load();
    } catch (e) {
      setStatus(e?.message || "Failed to post reply.");
    } finally {
      setSubmitting(false);
    }
  }

  async function upvote(node) {
    if (!canInteract || !node?.id) return;
    setBusyId(node.id);
    setStatus("");
    try {
      const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
      const token = (await getAccessToken()) || "";
      if (!token) throw new Error("Sign in to upvote.");
      await voteProtocolComment(node.id, true, token, {
        cid: node.cid || "",
        ownerId: privy.user?.id || "",
        getAccessToken,
      });
      await load();
    } catch (e) {
      setStatus(e?.message || "Upvote failed.");
    } finally {
      setBusyId("");
    }
  }

  async function syncProof(reviewId) {
    if (!canInteract) return;
    setBusyId(reviewId);
    setStatus("");
    try {
      const wallet = solanaWallets[0]?.address || "";
      const res = await fetch(`/api/onchain/review-proof/${encodeURIComponent(reviewId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ reviewerWallet: wallet }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setStatus(j.error || "Proof sync failed.");
      } else {
        setStatus(`Proof synced (${j.protocol?.commitmentStatus || "recorded"}).`);
        onProofSynced?.();
      }
    } catch (e) {
      setStatus(e?.message || "Proof sync failed.");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.82rem" }}>
        Canonical thread: <code>{target.id}</code>
      </p>
      {needsCommenterSwitch ? (
        <div
          className="cta-row"
          style={{
            marginBottom: "0.65rem",
            padding: "0.55rem 0.75rem",
            borderRadius: 10,
            background: "rgba(240, 249, 255, 0.85)",
            border: "1px solid rgba(14, 165, 233, 0.24)",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span className="muted" style={{ fontSize: "0.82rem" }}>
            Signed in with Creator login. Switch to Commenter Login to upvote or reply on Comment Protocol.
          </span>
          <button type="button" className="btn btn-sm btn-secondary" onClick={openCommenterLogin}>
            Switch to Commenter Login
          </button>
        </div>
      ) : null}
      {hasWatchdogPosts ? (
        <ForceIncludeWatchdogBar
          targetUrl={target.id}
          loadedComments={thread}
          threadLoaded={threadState === "ready"}
          threadUnavailable={threadState === "unavailable"}
          filterIsAll
          onIngested={() => void load()}
        />
      ) : null}
      {status ? (
        <p className="muted" role="status">
          {status}
        </p>
      ) : null}
      {threadState === "loading" ? (
        <p className="muted">Loading Comment Protocol thread…</p>
      ) : threadState === "unavailable" ? (
        <ThreadUnavailableBanner onRetry={() => void load()} />
      ) : !thread.length ? (
        <p className="muted">No protocol comments yet.</p>
      ) : (
        <ul style={{ listStyle: "none", paddingLeft: 0 }}>
          {thread.map((node) => (
            <CommentNode
              key={node.id}
              node={node}
              depth={0}
              target={target}
              canInteract={canInteract}
              busyId={busyId}
              onReply={setReplyParent}
              onUpvote={upvote}
              onSyncProof={syncProof}
              reviewByProtocolId={reviewByProtocolId}
            />
          ))}
        </ul>
      )}
      {canInteract && replyParent ? (
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="field">
            <label htmlFor="cp-reply-body">Replying to {replyParent.slice(0, 8)}…</label>
            <textarea
              id="cp-reply-body"
              value={replyBody}
              onChange={(e) => setReplyBody(e.target.value)}
              rows={3}
              placeholder="Write a constructive reply…"
            />
          </div>
          <div className="cta-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={submitting}
              onClick={submitReply}
            >
              {submitting ? "Posting…" : "Post reply"}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setReplyParent("");
                setReplyBody("");
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ProtocolThread(props) {
  const { hasPrivy } = useAuthMode();
  if (!hasPrivy) {
    return (
      <ProtocolThreadReadOnly
        requestId={props.requestId}
        videoId={props.videoId}
        reviews={props.reviews}
      />
    );
  }
  return <ProtocolThreadInteractive {...props} />;
}
