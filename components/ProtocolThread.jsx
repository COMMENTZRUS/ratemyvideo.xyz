"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePrivy, useSignMessage } from "@privy-io/react-auth";
import { useSolanaWallets } from "@privy-io/react-auth/solana";
import { fetchReviewRequestThread, postReviewRequestComment, voteProtocolComment } from "@/lib/commentProtocol/adapter.js";
import { getCommentProtocolApiBase } from "@/lib/commentProtocol/constants.js";

function CommentNode({ node, depth, onReply, onUpvote, onSyncProof, reviewByProtocolId }) {
  const linked = reviewByProtocolId.get(node.id);
  return (
    <li style={{ marginLeft: depth * 16, marginBottom: "0.75rem" }}>
      <div>
        <span className="muted">{node.authorUsername || node.authorWallet?.slice(0, 8)}</span>
        {typeof node.score === "number" ? <span className="muted"> · {node.score} pts</span> : null}
        {linked?.commitmentStatus ? (
          <span className="muted"> · on-chain: {linked.commitmentStatus}</span>
        ) : null}
      </div>
      <div>{node.body}</div>
      {linked?.solanaCommitTx ? (
        <div className="muted" style={{ fontSize: "0.8rem" }}>
          Solana tx:{" "}
          <a href={`https://explorer.solana.com/tx/${linked.solanaCommitTx}?cluster=devnet`} target="_blank" rel="noreferrer">
            {linked.solanaCommitTx.slice(0, 12)}…
          </a>
        </div>
      ) : null}
      <div style={{ marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-secondary" style={{ fontSize: "0.8rem" }} onClick={() => onUpvote(node.id)}>
          Upvote
        </button>
        <button type="button" className="btn btn-secondary" style={{ fontSize: "0.8rem" }} onClick={() => onReply(node.id)}>
          Reply
        </button>
        {linked?.id ? (
          <button type="button" className="btn btn-secondary" style={{ fontSize: "0.8rem" }} onClick={() => onSyncProof(linked.id)}>
            Sync on-chain proof
          </button>
        ) : null}
      </div>
      {node.replies?.length ? (
        <ul style={{ listStyle: "none", paddingLeft: 0, marginTop: 8 }}>
          {node.replies.map((r) => (
            <CommentNode
              key={r.id}
              node={r}
              depth={depth + 1}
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

export function ProtocolThread({ requestId, reviews = [], allowInteract = true }) {
  const privy = usePrivy();
  const { signMessage } = useSignMessage();
  const { wallets } = useSolanaWallets();
  const [thread, setThread] = useState([]);
  const [replyParent, setReplyParent] = useState("");
  const [replyBody, setReplyBody] = useState("");
  const [status, setStatus] = useState("");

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
    load();
  }, [load]);

  async function submitReply() {
    if (!allowInteract || !privy.authenticated) return;
    const wallet = wallets[0]?.address;
    if (!wallet) {
      setStatus("Connect Privy Solana wallet to reply");
      return;
    }
    const token = (await privy.getAccessToken?.()) || "";
    setStatus("");
    await postReviewRequestComment({
      requestId,
      walletAddress: wallet,
      body: replyBody,
      parentId: replyParent || null,
      accessToken: token,
      signMessage: async (message, address) => {
        const { signature } = await signMessage({ message }, { address, uiOptions: { showWalletUIs: false } });
        return signature;
      },
    });
    setReplyBody("");
    setReplyParent("");
    setStatus("Reply posted to Comment Protocol");
    await load();
  }

  async function upvote(commentId) {
    if (!allowInteract || !privy.authenticated) return;
    const token = (await privy.getAccessToken?.()) || "";
    await voteProtocolComment(commentId, true, token);
    await load();
  }

  async function syncProof(reviewId) {
    const wallet = wallets[0]?.address || "";
    const res = await fetch(`/api/onchain/review-proof/${reviewId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ reviewerWallet: wallet }),
    });
    const j = await res.json().catch(() => ({}));
    setStatus(res.ok ? `Proof synced (${j.protocol?.commitmentStatus})` : j.error || "Sync failed");
  }

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.85rem" }}>
        Thread target: {getCommentProtocolApiBase()} · protocol comments with nested replies
      </p>
      {status ? <p className="muted">{status}</p> : null}
      {!thread.length ? <p className="muted">No protocol comments yet.</p> : null}
      <ul style={{ listStyle: "none", paddingLeft: 0 }}>
        {thread.map((node) => (
          <CommentNode
            key={node.id}
            node={node}
            depth={0}
            onReply={setReplyParent}
            onUpvote={upvote}
            onSyncProof={syncProof}
            reviewByProtocolId={reviewByProtocolId}
          />
        ))}
      </ul>
      {allowInteract && replyParent ? (
        <div className="panel" style={{ marginTop: 12 }}>
          <p className="muted">Replying to {replyParent.slice(0, 8)}…</p>
          <textarea value={replyBody} onChange={(e) => setReplyBody(e.target.value)} rows={3} style={{ width: "100%" }} />
          <button type="button" className="btn btn-primary" style={{ marginTop: 8 }} onClick={submitReply}>
            Post reply
          </button>
          <button type="button" className="btn btn-secondary" style={{ marginLeft: 8, marginTop: 8 }} onClick={() => setReplyParent("")}>
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  );
}
