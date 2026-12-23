"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy } from "@privy-io/react-auth";
import { useWallets as useSolanaWallets } from "@privy-io/react-auth/solana";
import { distributeEscrowCents } from "@/lib/rmv/bountyScoring.js";
import {
  postReviewRequestComment,
  voteProtocolComment,
} from "@/lib/commentProtocol/adapter.js";
import { UsdcTipButton } from "@/components/UsdcTipButton";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import styles from "./VideoCommentPool.module.css";

const DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];
const HAS_PRIVY = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());

function formatRelativeTime(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

async function syncServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Could not start session");
  }
}

export function VideoCommentPool(props) {
  if (!HAS_PRIVY) {
    return <VideoCommentPoolInner {...props} privy={null} solanaWallets={[]} />;
  }
  return <VideoCommentPoolPrivy {...props} />;
}

function VideoCommentPoolPrivy(props) {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  return <VideoCommentPoolInner {...props} privy={privy} solanaWallets={solanaWallets} />;
}

function VideoCommentPoolInner({
  requestId = "",
  videoId = "",
  videoTitle = "Video",
  shareUrl = "",
  isOwner = false,
  bounty: initialBounty = null,
  initialReviews = null,
  onSeekSeconds = null,
  onPoolChanged = null,
  privy = null,
  solanaWallets = [],
}) {
  const [activeTab, setActiveTab] = useState("pool");
  const [sortMode, setSortMode] = useState("rank");
  const [reviews, setReviews] = useState(Array.isArray(initialReviews) ? initialReviews : []);
  const [bounty, setBounty] = useState(initialBounty);
  const [requestStatus, setRequestStatus] = useState("open");
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [loading, setLoading] = useState(Boolean(requestId && !Array.isArray(initialReviews)));
  const [sessionUser, setSessionUser] = useState(null);
  const [syncingAuth, setSyncingAuth] = useState(false);

  // Composer state
  const [body, setBody] = useState("");
  const [showRatings, setShowRatings] = useState(false);
  const [scores, setScores] = useState({
    hook: 4,
    pacing: 4,
    clarity: 4,
    emotion: 4,
    conversion: 4,
  });
  const [keepWatching, setKeepWatching] = useState("yes");
  const [submitting, setSubmitting] = useState(false);

  // Upvote + creator ranking state
  const [votingId, setVotingId] = useState("");
  const [orderDirty, setOrderDirty] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [notice, setNotice] = useState({ type: "", text: "" });
  const autoSyncRef = useRef("");

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { credentials: "include" });
      if (res.ok) {
        const j = await res.json();
        setSessionUser(j.user || null);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const loadPool = useCallback(async () => {
    if (!requestId) {
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/public`, {
        credentials: "include",
      });
      if (!res.ok) return;
      const j = await res.json();
      setReviews(Array.isArray(j.reviews) ? j.reviews : []);
      if (j.bounty !== undefined) setBounty(j.bounty);
      if (j.request?.status) setRequestStatus(j.request.status);
      if (j.request?.reviewerTarget) setReviewerTarget(Number(j.request.reviewerTarget) || 10);
      setOrderDirty(false);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  useEffect(() => {
    if (Array.isArray(initialReviews)) {
      setReviews(initialReviews);
      setOrderDirty(false);
    }
  }, [initialReviews]);

  useEffect(() => {
    if (initialBounty !== undefined && initialBounty !== null) {
      setBounty(initialBounty);
    }
  }, [initialBounty]);

  useEffect(() => {
    if (requestId) {
      void loadPool();
    }
  }, [requestId, loadPool]);

  // Auto-sync Privy auth into RMV server session if user signs in here
  const privyUserId = privy?.user?.id || "";
  useEffect(() => {
    if (!HAS_PRIVY || !privy || sessionUser?.id) return;
    if (!privy.ready || !privy.authenticated || !privyUserId) return;
    if (autoSyncRef.current === privyUserId) return;
    autoSyncRef.current = privyUserId;

    let cancelled = false;
    setSyncingAuth(true);
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await syncServerSession({
          privyUserId,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        if (!cancelled) {
          await loadSession();
          await loadPool();
        }
      } catch {
        // ignore silent sync failures
      } finally {
        if (!cancelled) setSyncingAuth(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [privy, sessionUser?.id, privyUserId, solanaWallets, loadSession, loadPool]);

  const handleSignIn = useCallback(async () => {
    if (!HAS_PRIVY || !privy) {
      setNotice({ type: "error", text: "Sign-in is not configured in this environment." });
      return;
    }
    setNotice({ type: "", text: "" });
    try {
      if (privy.authenticated && privy.user?.id) {
        setSyncingAuth(true);
        const accessToken = (await privy.getAccessToken?.()) || "";
        await syncServerSession({
          privyUserId: privy.user.id,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        await loadSession();
        await loadPool();
        setSyncingAuth(false);
        return;
      }
      await privy.login();
    } catch (e) {
      setSyncingAuth(false);
      setNotice({ type: "error", text: e?.message || "Could not open sign-in." });
    }
  }, [privy, solanaWallets, loadSession, loadPool]);

  const projectedPayoutCents = useMemo(() => {
    if (!bounty || !reviews.length) return [];
    const netPoolCents = Number(bounty.net_pool_cents ?? bounty.amount_cents ?? 0);
    if (netPoolCents <= 0) return [];
    const maxWinners = Math.min(
      Math.max(1, Math.floor((reviews.length * Number(bounty.min_top_percentile || 100)) / 100)),
      netPoolCents,
    );
    return distributeEscrowCents(netPoolCents, maxWinners, bounty.split_mode || "equal");
  }, [bounty, reviews.length]);

  const payoutById = useMemo(() => {
    const map = new Map();
    reviews.forEach((r, idx) => {
      map.set(r.id, { rank: idx + 1, cents: projectedPayoutCents[idx] || 0 });
    });
    return map;
  }, [reviews, projectedPayoutCents]);

  const displayedReviews = useMemo(() => {
    if (sortMode === "upvotes") {
      return [...reviews].sort(
        (a, b) =>
          Number(b.upvoteCount || 0) - Number(a.upvoteCount || 0) ||
          Number(b.aiScore || 0) - Number(a.aiScore || 0),
      );
    }
    if (sortMode === "newest") {
      return [...reviews].sort((a, b) => Date.parse(b.createdAt || "") - Date.parse(a.createdAt || ""));
    }
    return reviews;
  }, [reviews, sortMode]);

  const alreadyCommented = Boolean(
    sessionUser?.id && reviews.some((r) => r.reviewerUserId && r.reviewerUserId === sessionUser.id),
  );

  async function handlePostComment(e) {
    e.preventDefault();
    if (!requestId) {
      setNotice({ type: "error", text: "No open comment pool is attached to this video yet." });
      return;
    }
    const clean = body.trim();
    if (clean.length < 10) {
      setNotice({
        type: "error",
        text: "Please write at least 10 characters of helpful feedback to enter the pool.",
      });
      return;
    }
    setSubmitting(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          body: clean,
          scores: showRatings ? scores : undefined,
          keepWatching,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: j.error || "Could not post your comment." });
        return;
      }

      // Best-effort silent 1-click delegated Ed25519 mirror to Comment Protocol (zero wallet popups)
      if (j.reviewId && privy?.authenticated && privy?.user?.id) {
        void (async () => {
          try {
            const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
            const accessToken = (await getAccessToken()) || "";
            const posted = await postReviewRequestComment({
              requestId,
              target: shareUrl ? { type: "url", id: shareUrl } : undefined,
              body: clean,
              ownerId: privy.user.id,
              getAccessToken,
              accessToken,
            });
            if (posted?.id) {
              await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({
                  reviewId: j.reviewId,
                  protocolCommentId: posted.id,
                  protocolCid: posted.cid || "",
                }),
              });
            }
          } catch {
            // RateMyVideo pool comment is already persisted; protocol mirror is best-effort
          }
        })();
      }

      setBody("");
      setShowRatings(false);
      setNotice({
        type: "ok",
        text: "Comment posted & AI-scored in the prize pool!",
      });
      await loadPool();
      onPoolChanged?.();
    } catch (err) {
      setNotice({ type: "error", text: err?.message || "Could not post your comment." });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleUpvote(reviewId) {
    if (!sessionUser?.id) {
      await handleSignIn();
      return;
    }
    setVotingId(reviewId);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(reviewId)}/vote`, {
        method: "POST",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: j.error || "Could not save upvote." });
        return;
      }
      setReviews((prev) =>
        prev.map((r) =>
          r.id === reviewId
            ? { ...r, upvoteCount: Number(j.upvoteCount || 0), viewerUpvoted: Boolean(j.upvoted) }
            : r,
        ),
      );

      // Best-effort silent 1-click ZK-verifiable Ed25519 vote mirror on Comment Protocol
      // Only mirror upvotes — un-upvoting locally must not cast a signed -1 downvote on-protocol
      const targetRev = reviews.find((r) => r.id === reviewId);
      if (j.upvoted === true && targetRev?.protocolCommentId && privy?.authenticated && privy?.user?.id) {
        void (async () => {
          try {
            const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
            const token = (await getAccessToken()) || "";
            if (!token) return;
            await voteProtocolComment(targetRev.protocolCommentId, true, token, {
              cid: targetRev.protocolCid || "",
              ownerId: privy.user.id,
              getAccessToken,
            });
          } catch {
            // Local upvote is already persisted
          }
        })();
      }
    } catch (err) {
      setNotice({ type: "error", text: err?.message || "Could not save upvote." });
    } finally {
      setVotingId("");
    }
  }

  const isSettlementLocked =
    bounty?.status === "settled" ||
    bounty?.status === "settlement_partial" ||
    bounty?.status === "settling";

  function moveReview(index, delta) {
    if (isSettlementLocked) return;
    setSortMode("rank");
    setReviews((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
    setOrderDirty(true);
    setNotice({ type: "", text: "" });
  }

  async function handleSaveRanking() {
    if (!requestId || !reviews.length || isSettlementLocked) return;
    setSavingOrder(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/ranking`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderedReviewIds: reviews.map((r) => r.id) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: j.error || "Could not save ranking." });
      } else {
        setOrderDirty(false);
        setNotice({
          type: "ok",
          text: "Creator ranking saved. Click Finish Campaign whenever you're ready to pay winners.",
        });
      }
    } catch (err) {
      setNotice({ type: "error", text: err?.message || "Could not save ranking." });
    } finally {
      setSavingOrder(false);
    }
  }

  async function handleFinishCampaign() {
    if (!requestId || !reviews.length || isSettlementLocked) return;
    setFinishing(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderedReviewIds: reviews.map((r) => r.id) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ type: "error", text: j.error || "Could not finish campaign." });
      } else {
        setOrderDirty(false);
        setNotice({
          type: "ok",
          text: `Campaign finished! Distributed $${(Number(j.netPayoutCents || 0) / 100).toFixed(2)} USDC across ${j.winnerCount} winning commenter${j.winnerCount === 1 ? "" : "s"}.`,
        });
        await loadPool();
        onPoolChanged?.();
      }
    } catch (err) {
      setNotice({ type: "error", text: err?.message || "Could not finish campaign." });
    } finally {
      setFinishing(false);
    }
  }

  const netPoolUsd = bounty
    ? (Number(bounty.net_pool_cents ?? bounty.amount_cents ?? 0) / 100).toFixed(2)
    : "";
  const canReorder = Boolean(
    isOwner && sortMode === "rank" && !isSettlementLocked && reviews.length > 1,
  );

  return (
    <section className={styles.poolWrap} aria-label="Comment Pool">
      <div className={styles.poolHeader}>
        <div className={styles.headerLeft}>
          <div className={styles.titleRow}>
            <h2 className={styles.title}>Comment Pool</h2>
            <span className={styles.countPill}>
              {reviews.length}
              {reviewerTarget ? ` / ${reviewerTarget}` : ""}
            </span>
            {bounty ? (
              <span className={styles.poolPill}>
                ${netPoolUsd} {bounty.asset || "USDC"} Pool ·{" "}
                {bounty.split_mode === "weighted" ? "Weighted (3× → 1/3×)" : "Equal split"} ·{" "}
                {bounty.status}
              </span>
            ) : null}
          </div>
          <p className={styles.subtext}>
            {isOwner
              ? "Comments are pre-ranked by AI quality. Use ▲ / ▼ to set your final order before distributing the prize pool."
              : "Post helpful, specific feedback to rank at the top and earn from the creator's USDC prize pool."}
          </p>
        </div>

        <div className={styles.tabGroup} role="tablist" aria-label="Comment view">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "pool"}
            className={`${styles.tabBtn} ${activeTab === "pool" ? styles.tabBtnActive : ""}`}
            onClick={() => setActiveTab("pool")}
          >
            Prize Pool ({reviews.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "embed"}
            className={`${styles.tabBtn} ${activeTab === "embed" ? styles.tabBtnActive : ""}`}
            onClick={() => setActiveTab("embed")}
          >
            Embed &amp; Protocol
          </button>
        </div>
      </div>

      <div className={styles.body}>
        {activeTab === "embed" ? (
          <CommentProtocolEmbed
            targetUrl={shareUrl}
            shareUrl={shareUrl}
            minHeight={400}
            title={`Comment Protocol discussion for ${videoTitle}`}
          />
        ) : (
          <>
            {notice.text ? (
              <p
                className={notice.type === "error" ? styles.noticeErr : styles.noticeOk}
                role={notice.type === "error" ? "alert" : "status"}
              >
                {notice.text}
              </p>
            ) : null}

            {/* Inline comment composer */}
            <div className={styles.composerCard}>
              {!requestId ? (
                <div className={styles.promptRow}>
                  <p className={styles.promptText}>
                    This video does not have an open prize pool campaign yet.
                  </p>
                  <Link href="/" className={styles.primaryBtn}>
                    + Launch a Video Pool
                  </Link>
                </div>
              ) : isOwner ? (
                <div className={styles.promptRow}>
                  <p className={styles.promptText}>
                    <strong>Creator view:</strong> Share this link to gather feedback. Once comments
                    arrive, reorder winners with <strong>▲ / ▼</strong> and click{" "}
                    <strong>Finish Campaign</strong> to pay out the USDC pool.
                  </p>
                  {reviews.length > 0 && !isSettlementLocked ? (
                    <div className={styles.creatorActions}>
                      {orderDirty ? (
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          disabled={savingOrder || finishing || isSettlementLocked}
                          onClick={handleSaveRanking}
                        >
                          {savingOrder ? "Saving…" : "Save ranking"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className={styles.primaryBtn}
                        disabled={finishing || savingOrder || isSettlementLocked}
                        onClick={handleFinishCampaign}
                      >
                        {finishing ? "Distributing…" : "Finish Campaign & Distribute Pool"}
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : requestStatus !== "open" || isSettlementLocked ? (
                <p className={styles.promptText}>
                  This feedback pool is closed (
                  {bounty?.status === "settled"
                    ? "USDC distributed"
                    : bounty?.status === "settlement_partial"
                      ? "settlement partially distributed"
                      : bounty?.status === "settling"
                        ? "settling USDC"
                        : requestStatus}
                  ).
                </p>
              ) : !sessionUser ? (
                <div className={styles.promptRow}>
                  <p className={styles.promptText}>
                    Sign in to post your critique, upvote helpful comments, and compete for the{" "}
                    {bounty ? `$${netPoolUsd} USDC` : "creator"} pool.
                  </p>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={syncingAuth}
                    onClick={handleSignIn}
                  >
                    {syncingAuth ? "Connecting…" : "Sign in to Comment →"}
                  </button>
                </div>
              ) : alreadyCommented ? (
                <p className={styles.promptText}>
                  ✓ Your feedback is in the pool! You can upvote other great critiques or tip helpful
                  commenters below.
                </p>
              ) : (
                <form onSubmit={handlePostComment}>
                  <textarea
                    aria-label="Write your video feedback comment"
                    className={styles.composerTextarea}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="What caught your attention first? Where did pacing dip, and what single edit would make this video hit harder?"
                    maxLength={12000}
                  />

                  {showRatings ? (
                    <div className={styles.ratingsGrid}>
                      {DIMS.map((dim) => (
                        <div key={dim} className={styles.ratingItem}>
                          <span className={styles.ratingLabel}>{dim}</span>
                          <div className={styles.ratingPills}>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <button
                                key={n}
                                type="button"
                                aria-pressed={scores[dim] === n}
                                aria-label={`Rate ${dim} ${n} out of 5`}
                                className={`${styles.scoreChip} ${scores[dim] === n ? styles.scoreChipActive : ""}`}
                                onClick={() => setScores((prev) => ({ ...prev, [dim]: n }))}
                              >
                                {n}
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                      <div className={styles.ratingItem}>
                        <span className={styles.ratingLabel}>Keep watching?</span>
                        <div className={styles.ratingPills}>
                          {["yes", "maybe", "no"].map((opt) => (
                            <button
                              key={opt}
                              type="button"
                              aria-pressed={keepWatching === opt}
                              className={`${styles.keepBtn} ${keepWatching === opt ? styles.keepBtnActive : ""}`}
                              onClick={() => setKeepWatching(opt)}
                            >
                              {opt}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}

                  <div className={styles.composerBar}>
                    <button
                      type="button"
                      className={styles.ratingsToggle}
                      aria-expanded={showRatings}
                      onClick={() => setShowRatings((v) => !v)}
                    >
                      {showRatings ? "Hide 1–5 ratings" : "+ Add 1–5 ratings (boosts AI rank)"}
                    </button>
                    <button type="submit" className={styles.primaryBtn} disabled={submitting}>
                      {submitting ? "Posting…" : "Post Comment to Pool →"}
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Sort toolbar */}
            {reviews.length > 0 ? (
              <div className={styles.toolbar}>
                <div className={styles.sortRow}>
                  <span className={styles.sortLabel}>Sort:</span>
                  <button
                    type="button"
                    aria-pressed={sortMode === "rank"}
                    className={`${styles.sortPill} ${sortMode === "rank" ? styles.sortPillActive : ""}`}
                    onClick={() => setSortMode("rank")}
                  >
                    AI &amp; Creator Rank
                  </button>
                  <button
                    type="button"
                    aria-pressed={sortMode === "upvotes"}
                    className={`${styles.sortPill} ${sortMode === "upvotes" ? styles.sortPillActive : ""}`}
                    onClick={() => setSortMode("upvotes")}
                  >
                    Most Upvoted
                  </button>
                  <button
                    type="button"
                    aria-pressed={sortMode === "newest"}
                    className={`${styles.sortPill} ${sortMode === "newest" ? styles.sortPillActive : ""}`}
                    onClick={() => setSortMode("newest")}
                  >
                    Newest
                  </button>
                </div>
              </div>
            ) : null}

            {/* Comments feed */}
            {loading ? (
              <div className={styles.emptyState}>
                <p className={styles.emptySub}>Loading comment pool…</p>
              </div>
            ) : displayedReviews.length === 0 ? (
              <div className={styles.emptyState}>
                <p className={styles.emptyTitle}>No comments in this pool yet</p>
                <p className={styles.emptySub}>
                  {bounty
                    ? `Be the first to share thoughtful feedback and claim a share of the $${netPoolUsd} ${bounty.asset || "USDC"} pool.`
                    : "Be the first to share helpful feedback on this video."}
                </p>
              </div>
            ) : (
              <div className={styles.feed}>
                {displayedReviews.map((r, idx) => {
                  const info = payoutById.get(r.id) || { rank: idx + 1, cents: 0 };
                  const isTopWinner = info.cents > 0;
                  return (
                    <article
                      key={r.id}
                      className={`${styles.commentCard} ${isTopWinner ? styles.commentCardWinner : ""}`}
                    >
                      <div className={styles.voteCol}>
                        <button
                          type="button"
                          className={`${styles.upvoteBtn} ${r.viewerUpvoted ? styles.upvoteBtnActive : ""}`}
                          disabled={votingId === r.id}
                          onClick={() => handleToggleUpvote(r.id)}
                          aria-label={r.viewerUpvoted ? "Remove upvote" : "Upvote comment"}
                          title={r.viewerUpvoted ? "Upvoted" : "Upvote helpful comment"}
                        >
                          <span className={styles.upvoteArrow}>▲</span>
                          <span className={styles.upvoteNum}>{Number(r.upvoteCount || 0)}</span>
                        </button>
                      </div>

                      <div className={styles.commentMain}>
                        <div className={styles.commentMeta}>
                          <div className={styles.metaBadges}>
                            <span
                              className={`${styles.rankPill} ${isTopWinner ? styles.rankPillTop : ""}`}
                            >
                              #{info.rank}
                            </span>
                            <strong>{r.reviewerHandle || "commenter"}</strong>
                            {r.createdAt ? <span>· {formatRelativeTime(r.createdAt)}</span> : null}
                            {typeof r.aiScore === "number" && r.aiScore > 0 ? (
                              <span className={styles.aiPill}>
                                AI {Math.round(r.aiScore * 100)}/100
                              </span>
                            ) : null}
                            {info.cents > 0 ? (
                              <span className={styles.payoutPill}>
                                Est. ${(info.cents / 100).toFixed(2)} {bounty?.asset || "USDC"}
                              </span>
                            ) : null}
                            {r.keepWatching ? <span>· Keep watching: {r.keepWatching}</span> : null}
                          </div>

                          <div className={styles.commentActions}>
                            {canReorder ? (
                              <>
                                <button
                                  type="button"
                                  className={styles.reorderBtn}
                                  disabled={idx === 0 || savingOrder || finishing}
                                  onClick={() => moveReview(idx, -1)}
                                  title="Move rank up"
                                  aria-label={`Move ${r.reviewerHandle || "comment"} up`}
                                >
                                  ▲
                                </button>
                                <button
                                  type="button"
                                  className={styles.reorderBtn}
                                  disabled={idx === reviews.length - 1 || savingOrder || finishing}
                                  onClick={() => moveReview(idx, 1)}
                                  title="Move rank down"
                                  aria-label={`Move ${r.reviewerHandle || "comment"} down`}
                                >
                                  ▼
                                </button>
                              </>
                            ) : null}

                            {r.reviewerUserId ? (
                              <UsdcTipButton
                                recipientUserId={r.reviewerUserId}
                                recipientHandle={r.reviewerHandle || "commenter"}
                                videoId={videoId}
                                reviewId={r.id}
                                isOwn={Boolean(
                                  sessionUser?.id && r.reviewerUserId && sessionUser.id === r.reviewerUserId,
                                )}
                                buttonLabel="💰 Tip"
                                compact
                              />
                            ) : null}

                            {isOwner && r.reviewerUserId ? (
                              <Link
                                href={`/profile?dm=${encodeURIComponent(r.reviewerUserId)}${
                                  videoId ? `&video=${encodeURIComponent(videoId)}` : ""
                                }`}
                                className={styles.secondaryBtn}
                                title="Send a direct message or private video invite"
                              >
                                ✉ Message
                              </Link>
                            ) : null}
                          </div>
                        </div>

                        <p className={styles.commentBody}>{r.body}</p>

                        {r.scores && typeof r.scores === "object" ? (
                          <div className={styles.dimPills}>
                            {DIMS.map((d) =>
                              r.scores[d] ? (
                                <span key={d} className={styles.dimPill}>
                                  {d} {r.scores[d]}/5
                                </span>
                              ) : null,
                            )}
                          </div>
                        ) : null}

                        {Array.isArray(r.timestamps) && r.timestamps.length > 0 ? (
                          <div className={styles.dimPills}>
                            {r.timestamps.map((t, ti) => {
                              const mm = Math.floor((t.seconds || 0) / 60);
                              const ss = String((t.seconds || 0) % 60).padStart(2, "0");
                              return (
                                <button
                                  key={ti}
                                  type="button"
                                  className={styles.secondaryBtn}
                                  onClick={() => onSeekSeconds?.(Number(t.seconds || 0))}
                                >
                                  ▶ {mm}:{ss} — {t.note}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
