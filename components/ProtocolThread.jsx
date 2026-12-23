"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import {
  useSignMessage as useSolanaSignMessage,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import {
  computeTargetHashAsync,
  verifyCommentLocally,
} from "@commentzrus/protocol-sdk/browser";
import {
  fetchCommentProof,
  fetchReviewRequestThread,
  postReviewRequestComment,
  voteProtocolComment,
} from "@/lib/commentProtocol/adapter.js";
import { getRmvAppId, safeArweaveUrl } from "@/lib/commentProtocol/constants.js";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target.js";
import { signPrivySolanaMessage } from "@/lib/solana/privySolana.js";
import { ForceIncludeWatchdogBar } from "@/components/ForceIncludeWatchdogBar.jsx";

function explorerClusterQuery() {
  const net = String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").toLowerCase();
  if (net === "mainnet" || net === "mainnet-beta") return "";
  if (net === "testnet") return "?cluster=testnet";
  const rpc = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").toLowerCase();
  if (rpc.includes("mainnet")) return "";
  if (rpc.includes("testnet")) return "?cluster=testnet";
  return "?cluster=devnet";
}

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
  const ipfsCid = String(
    node.cid || linked?.protocolCid || linked?.protocol_cid || "",
  ).trim();
  const arweaveUrl = safeArweaveUrl(node.arweaveTxId, node.arweaveUrl);
  const cleanForceTx = typeof node.forceIncludeTxSig === "string" ? node.forceIncludeTxSig.trim() : "";
  const isForceIncluded = node.source === "solana_force_include" || Boolean(cleanForceTx);
  const localVer = proofDetail?.localVerification || node.localVerification || null;
  const isTampered = localVer?.status === "tampered";
  const proofArweaveHref = proofDetail
    ? safeArweaveUrl(proofDetail.arweaveTxId, proofDetail.arweaveUrl)
    : null;

  // Comment Protocol Merkle batch anchors (node.commitTxSignature) are committed on Solana mainnet.
  const solscanHref = commitTx
    ? `https://solscan.io/tx/${encodeURIComponent(commitTx)}${nodeCommitTx ? "" : explorerClusterQuery()}`
    : "";
  const proofHref = node.id
    ? `/api/comment-protocol/api/v1/comment/${encodeURIComponent(node.id)}/proof`
    : "";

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
        {typeof node.score === "number" ? <span>· ▲ {node.score}</span> : null}
        {commitmentStatus ? <span>· {commitmentStatus}</span> : null}
        {localVer?.status === "verified" ? (
          <span
            className="badge badge--ok"
            title={localVer.summary}
            style={{ fontSize: "0.73rem" }}
          >
            ✓ Verified locally
          </span>
        ) : isTampered ? (
          <span
            className="badge badge--warn"
            title={localVer.summary}
            style={{ fontSize: "0.73rem", color: "#991b1b" }}
          >
            ⚠ Unverified
          </span>
        ) : localVer?.status === "legacy" ? (
          <span
            className="badge"
            title={localVer.summary || "Unsigned legacy indexer record"}
            style={{ fontSize: "0.73rem", opacity: 0.85 }}
          >
            Unsigned legacy
          </span>
        ) : null}
        {!isTampered && commitTx ? (
          <a
            href={solscanHref}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title={`Verified on Solana (${commitTx})`}
            style={{ textDecoration: "none", fontSize: "0.73rem" }}
          >
            ✓ Solana ({commitTx.slice(0, 8)}…) ↗
          </a>
        ) : !isTampered && verifiedOnChain && proofHref ? (
          <a
            href={proofHref}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title="View Comment Protocol Merkle inclusion proof"
            style={{ textDecoration: "none", fontSize: "0.73rem" }}
          >
            ✓ On-chain proof
          </a>
        ) : null}
        {!isTampered && arweaveUrl ? (
          <a
            href={arweaveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title="Permanent Arweave DA artifact"
            style={{ textDecoration: "none", fontSize: "0.73rem" }}
          >
            ✓ Arweave ↗
          </a>
        ) : null}
        {isForceIncluded ? (
          cleanForceTx ? (
            <a
              href={`https://solscan.io/tx/${encodeURIComponent(cleanForceTx)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="badge badge--warn"
              title="Force-included directly via Solana L1 SPL Memo"
              style={{ textDecoration: "none", fontSize: "0.73rem" }}
            >
              ⚡ L1 Force-Included ↗
            </a>
          ) : (
            <span className="badge badge--warn" style={{ fontSize: "0.73rem" }}>
              ⚡ L1 Force-Included
            </span>
          )
        ) : null}
        {ipfsCid ? (
          <a
            href={`https://ipfs.io/ipfs/${encodeURIComponent(ipfsCid)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="badge"
            title={`Pinned on IPFS (${ipfsCid})`}
            style={{ textDecoration: "none", fontSize: "0.73rem" }}
          >
            ✓ IPFS
          </a>
        ) : null}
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

function ProtocolThreadReadOnly({ requestId, reviews = [] }) {
  const [thread, setThread] = useState([]);
  const [threadState, setThreadState] = useState("loading"); // loading | ready | unavailable
  const target = useMemo(() => reviewRequestThreadTarget(requestId), [requestId]);
  const reviewByProtocolId = useMemo(() => {
    const m = new Map();
    for (const r of reviews) {
      const pid = r.protocolCommentId || r.protocol_comment_id;
      if (pid) m.set(pid, r);
    }
    return m;
  }, [reviews]);

  const reload = useCallback(async () => {
    if (!requestId) return;
    setThreadState("loading");
    try {
      const tree = await fetchReviewRequestThread(requestId);
      setThread(tree);
      setThreadState("ready");
    } catch {
      setThread([]);
      setThreadState("unavailable");
    }
  }, [requestId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.82rem" }}>
        Canonical thread: <code>{target.id}</code>
      </p>
      <ForceIncludeWatchdogBar
        targetUrl={target.id}
        loadedComments={thread}
        threadLoaded={threadState === "ready"}
        threadUnavailable={threadState === "unavailable"}
        filterIsAll
        onIngested={() => void reload()}
      />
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

function ProtocolThreadInteractive({ requestId, reviews = [], allowInteract = true, onProofSynced }) {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { signMessage: signSolanaMessage } = useSolanaSignMessage();
  const [thread, setThread] = useState([]);
  const [threadState, setThreadState] = useState("loading"); // loading | ready | unavailable
  const [replyParent, setReplyParent] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState("");

  const target = useMemo(() => reviewRequestThreadTarget(requestId), [requestId]);

  const reviewByProtocolId = useMemo(() => {
    const m = new Map();
    for (const r of reviews) {
      const pid = r.protocolCommentId || r.protocol_comment_id;
      if (pid) m.set(pid, r);
    }
    return m;
  }, [reviews]);

  const load = useCallback(async () => {
    if (!requestId) return;
    setThreadState("loading");
    try {
      const tree = await fetchReviewRequestThread(requestId);
      setThread(tree);
      setThreadState("ready");
    } catch {
      setThread([]);
      setThreadState("unavailable");
    }
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const canInteract = Boolean(allowInteract && privy.authenticated);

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
      <ForceIncludeWatchdogBar
        targetUrl={target.id}
        loadedComments={thread}
        threadLoaded={threadState === "ready"}
        threadUnavailable={threadState === "unavailable"}
        filterIsAll
        onIngested={() => void load()}
      />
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
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  if (!hasPrivy) {
    return <ProtocolThreadReadOnly requestId={props.requestId} reviews={props.reviews} />;
  }
  return <ProtocolThreadInteractive {...props} />;
}
