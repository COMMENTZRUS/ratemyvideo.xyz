"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePrivy, useSignMessage, useWallets } from "@privy-io/react-auth";
import { useSolanaWallets } from "@privy-io/react-auth/solana";
import bs58 from "bs58";
import {
  fetchReviewRequestThread,
  postReviewRequestComment,
  voteProtocolComment,
} from "@/lib/commentProtocol/adapter.js";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target.js";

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
  canInteract,
  busyId,
  onReply,
  onUpvote,
  onSyncProof,
  reviewByProtocolId,
}) {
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

  // Comment Protocol Merkle batch anchors (node.commitTxSignature) are committed on Solana mainnet.
  const solscanHref = commitTx
    ? `https://solscan.io/tx/${encodeURIComponent(commitTx)}${nodeCommitTx ? "" : explorerClusterQuery()}`
    : "";
  const proofHref = node.id
    ? `/api/comment-protocol/api/v1/comment/${encodeURIComponent(node.id)}/proof`
    : "";

  return (
    <li
      style={{
        marginLeft: Math.min(depth, 4) * 16,
        marginBottom: "0.75rem",
        padding: "0.65rem 0.75rem",
        borderRadius: 10,
        background: "rgba(255,255,255,0.7)",
        border: "1px solid rgba(112,155,180,0.2)",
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
        <strong>{authorLabel}</strong>
        {typeof node.score === "number" ? <span>· {node.score} pts</span> : null}
        {commitmentStatus ? <span>· on-chain: {commitmentStatus}</span> : null}
        {commitTx ? (
          <a
            href={solscanHref}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title={`Verified on Solana (${commitTx})`}
            style={{ textDecoration: "none", fontSize: "0.75rem" }}
          >
            ✓ Solana ({commitTx.slice(0, 8)}…)
          </a>
        ) : verifiedOnChain && proofHref ? (
          <a
            href={proofHref}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title="View Comment Protocol Merkle inclusion proof"
            style={{ textDecoration: "none", fontSize: "0.75rem" }}
          >
            ✓ On-chain proof
          </a>
        ) : null}
        {ipfsCid ? (
          <a
            href={`https://ipfs.io/ipfs/${encodeURIComponent(ipfsCid)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="badge"
            title={`Pinned on IPFS (${ipfsCid})`}
            style={{ textDecoration: "none", fontSize: "0.75rem" }}
          >
            ✓ IPFS
          </a>
        ) : null}
      </div>
      <div style={{ whiteSpace: "pre-wrap" }}>{node.body}</div>
      {canInteract ? (
        <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={busyId === node.id}
            onClick={() => onUpvote(node.id)}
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
        </div>
      ) : null}
      {Array.isArray(node.replies) && node.replies.length > 0 ? (
        <ul style={{ listStyle: "none", paddingLeft: 0, marginTop: 8 }}>
          {node.replies.map((r) => (
            <CommentNode
              key={r.id}
              node={r}
              depth={depth + 1}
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

function ProtocolThreadReadOnly({ requestId, reviews = [] }) {
  const [thread, setThread] = useState([]);
  const [status, setStatus] = useState("");
  const target = useMemo(() => reviewRequestThreadTarget(requestId), [requestId]);
  const reviewByProtocolId = useMemo(() => {
    const m = new Map();
    for (const r of reviews) {
      const pid = r.protocolCommentId || r.protocol_comment_id;
      if (pid) m.set(pid, r);
    }
    return m;
  }, [reviews]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!requestId) return;
      try {
        const tree = await fetchReviewRequestThread(requestId);
        if (!cancelled) setThread(tree);
      } catch (e) {
        if (!cancelled) setStatus(e?.message || "Could not load Comment Protocol thread.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [requestId]);

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.82rem" }}>
        Canonical thread: <code>{target.id}</code>
      </p>
      {status ? (
        <p className="muted" role="status">
          {status}
        </p>
      ) : null}
      {!thread.length ? <p className="muted">No protocol comments yet.</p> : null}
      <ul style={{ listStyle: "none", paddingLeft: 0 }}>
        {thread.map((node) => (
          <CommentNode
            key={node.id}
            node={node}
            depth={0}
            canInteract={false}
            busyId=""
            onReply={() => {}}
            onUpvote={() => {}}
            onSyncProof={() => {}}
            reviewByProtocolId={reviewByProtocolId}
          />
        ))}
      </ul>
    </div>
  );
}

function ProtocolThreadInteractive({ requestId, reviews = [], allowInteract = true, onProofSynced }) {
  const privy = usePrivy();
  const { signMessage: signEvmMessage } = useSignMessage();
  const { wallets: evmWallets } = useWallets();
  const { wallets: solanaWallets } = useSolanaWallets();
  const [thread, setThread] = useState([]);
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
    try {
      const tree = await fetchReviewRequestThread(requestId);
      setThread(tree);
    } catch (e) {
      setStatus(e?.message || "Failed to load thread");
    }
  }, [requestId]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (!requestId) return;
      try {
        const tree = await fetchReviewRequestThread(requestId);
        if (active) setThread(tree);
      } catch (e) {
        if (active) setStatus(e?.message || "Failed to load thread");
      }
    })();
    return () => {
      active = false;
    };
  }, [requestId]);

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

    // Prefer Solana wallet signing with wallet.signMessage (Uint8Array), fall back to EVM wallet
    const solWallet = solanaWallets[0];
    const evmWallet = evmWallets[0];
    const address = solWallet?.address || evmWallet?.address || "";
    if (!address) {
      setStatus("Connect a wallet to sign replies.");
      return;
    }

    setSubmitting(true);
    setStatus("");
    try {
      const token = (await privy.getAccessToken?.()) || "";
      await postReviewRequestComment({
        requestId,
        walletAddress: address,
        body: cleanBody,
        parentId: replyParent || null,
        accessToken: token,
        signMessage: async (message, addr) => {
          if (solWallet && solWallet.address === addr && typeof solWallet.signMessage === "function") {
            const bytes = await solWallet.signMessage(new TextEncoder().encode(message));
            return typeof bytes === "string" ? bytes : bs58.encode(bytes);
          }
          const { signature } = await signEvmMessage(
            { message },
            { address: addr, uiOptions: { showWalletUIs: false } },
          );
          return signature;
        },
      });
      setReplyBody("");
      setReplyParent("");
      setStatus("Reply posted to Comment Protocol.");
      await load();
    } catch (e) {
      setStatus(e?.message || "Failed to post reply.");
    } finally {
      setSubmitting(false);
    }
  }

  async function upvote(commentId) {
    if (!canInteract) return;
    setBusyId(commentId);
    setStatus("");
    try {
      const token = (await privy.getAccessToken?.()) || "";
      if (!token) throw new Error("Sign in to upvote.");
      await voteProtocolComment(commentId, true, token);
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
      {status ? (
        <p className="muted" role="status">
          {status}
        </p>
      ) : null}
      {!thread.length ? <p className="muted">No protocol comments yet.</p> : null}
      <ul style={{ listStyle: "none", paddingLeft: 0 }}>
        {thread.map((node) => (
          <CommentNode
            key={node.id}
            node={node}
            depth={0}
            canInteract={canInteract}
            busyId={busyId}
            onReply={setReplyParent}
            onUpvote={upvote}
            onSyncProof={syncProof}
            reviewByProtocolId={reviewByProtocolId}
          />
        ))}
      </ul>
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
