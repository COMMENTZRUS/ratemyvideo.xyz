"use client";

import { useState } from "react";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { useAuthMode } from "@/components/AuthModeContext";
import { postReviewRequestComment } from "@/lib/commentProtocol/adapter";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";
import { pickPanoramaPlaybackId, pickRmvVideoIdForPlayback } from "@/lib/panoramaMarket";
import { signPrivySolanaMessage } from "@/lib/solana/privySolana";
import { DEFAULT_SCORES, SCORE_DIMS } from "@/components/dashboard/dashboardConstants";

export function ReviewQueueTab({
  openRequests,
  privy,
  solanaWallets,
  evmWallets,
  signEvmMessage,
  signSolanaMessage,
  onReport,
  refreshLists,
  flash,
}) {
  const { authRole, usesDedicatedCommenterPrivy, openCommenterLogin } = useAuthMode();
  const canWriteProtocol = authRole === "commenter" || !usesDedicatedCommenterPrivy;
  const [watchingRequestId, setWatchingRequestId] = useState("");
  const [watchSeconds, setWatchSeconds] = useState(0);
  const [reviewDrafts, setReviewDrafts] = useState({});
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [keepDrafts, setKeepDrafts] = useState({});
  const [tsNoteDrafts, setTsNoteDrafts] = useState({});
  const [tsListDrafts, setTsListDrafts] = useState({});
  const [submittingReviewId, setSubmittingReviewId] = useState("");

  async function submitReview(requestId) {
    const body = (reviewDrafts[requestId] || "").trim();
    if (body.length < 10) {
      flash("error", "Write at least 10 characters of constructive feedback.");
      return;
    }
    const scores = { ...DEFAULT_SCORES, ...(scoreDrafts[requestId] || {}) };
    const keepWatching = keepDrafts[requestId] || "maybe";
    const timestamps = tsListDrafts[requestId] || [];

    setSubmittingReviewId(requestId);
    flash("", "");
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ body, scores, keepWatching, timestamps }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(j.error || "Could not submit review");
      }

      const reqRow = openRequests.find((item) => item.id === requestId);
      const vidId = reqRow?.video_id || reqRow?.videoId || "";
      const threadTarget = vidId ? videoThreadTarget(vidId) : reviewRequestThreadTarget(requestId);
      const solWallet = solanaWallets[0];
      const evmWallet = evmWallets[0];
      const walletAddress = solWallet?.address || evmWallet?.address || "";
      const ownerId = privy.user?.id || "";
      let protocolLinked = false;
      if (canWriteProtocol && (ownerId || walletAddress) && privy.authenticated && j.reviewId) {
        try {
          const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
          const accessToken = (await getAccessToken()) || "";
          const posted = await postReviewRequestComment({
            requestId,
            target: threadTarget,
            walletAddress,
            body,
            accessToken,
            ownerId,
            getAccessToken,
            signMessage: async (message, addr) => {
              if (solWallet && solWallet.address === addr) {
                return signPrivySolanaMessage({
                  signMessage: signSolanaMessage,
                  message,
                  wallet: solWallet,
                });
              }
              const { signature } = await signEvmMessage(
                { message },
                { address: addr, uiOptions: { showWalletUIs: false } },
              );
              return signature;
            },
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
            protocolLinked = true;
          }
        } catch {
          // RMV review is already safely persisted
        }
      }

      setReviewDrafts((d) => ({ ...d, [requestId]: "" }));
      setTsListDrafts((d) => ({ ...d, [requestId]: [] }));
      setTsNoteDrafts((d) => ({ ...d, [requestId]: "" }));
      setWatchingRequestId("");
      await refreshLists();
      flash(
        "ok",
        protocolLinked
          ? `Review submitted & signed on Comment Protocol (${j.reviewCount} total).`
          : `Review submitted (${j.reviewCount} total).`,
      );
    } catch (err) {
      flash("error", err?.message || "Could not submit review.");
    } finally {
      setSubmittingReviewId("");
    }
  }

  return (
    <section className="panel" style={{ marginBottom: 0 }}>
      <h2>Open review queue</h2>
      <p className="muted">
        Watch creator cuts and leave structured scores + honest notes to build credibility and earn bounties.
      </p>
      {privy?.authenticated && !canWriteProtocol ? (
        <div
          className="cta-row"
          style={{
            marginBottom: "0.75rem",
            padding: "0.55rem 0.75rem",
            borderRadius: 10,
            background: "rgba(240, 249, 255, 0.85)",
            border: "1px solid rgba(14, 165, 233, 0.24)",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span className="muted" style={{ fontSize: "0.84rem" }}>
            Signed in with Creator login. Switch to Commenter Login to also mirror your reviews onto Comment Protocol.
          </span>
          <button type="button" className="btn btn-sm btn-secondary" onClick={openCommenterLogin}>
            Switch to Commenter Login
          </button>
        </div>
      ) : null}
      {openRequests.length === 0 ? (
        <p className="muted">No open review requests from other creators right now.</p>
      ) : (
        openRequests.map((r) => {
          const watching = watchingRequestId === r.id;
          const panId = pickPanoramaPlaybackId(r);
          const rmvVidId = pickRmvVideoIdForPlayback(r);
          const blobUrl = r.video_blob_url || r.videoBlobUrl || "";
          const scores = { ...DEFAULT_SCORES, ...(scoreDrafts[r.id] || {}) };
          const keep = keepDrafts[r.id] || "maybe";
          const alreadyReviewed = Boolean(r.already_reviewed);

          return (
            <div key={r.id} className="item-card">
              <div className="item-card__head">
                <div>
                  <strong>{r.video_title || r.video_id}</strong>{" "}
                  <span className="badge">
                    {r.review_mode === "hook" ? `Hook clip (${r.hook_seconds}s)` : "Full video"}
                  </span>{" "}
                  <span className="badge">
                    {r.review_count ?? 0} / {r.reviewer_target ?? 10} reviews
                  </span>
                  {r.bounty_amount_cents ? (
                    <>
                      {" "}
                      <span className="badge badge--warn">
                        Bounty ${(Number(r.bounty_amount_cents) / 100).toFixed(2)}
                      </span>
                    </>
                  ) : null}
                  {alreadyReviewed ? (
                    <>
                      {" "}
                      <span className="badge badge--ok">Reviewed</span>
                    </>
                  ) : null}
                  {r.goals ? (
                    <p className="muted" style={{ margin: "0.3rem 0 0" }}>
                      Goals: {r.goals}
                    </p>
                  ) : null}
                </div>
                <div className="cta-row">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => setWatchingRequestId(watching ? "" : r.id)}
                  >
                    {watching ? "Hide video" : "Watch video"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() =>
                      onReport({
                        targetType: "review_request",
                        targetId: r.id,
                        label: r.video_title || r.id,
                      })
                    }
                  >
                    Report
                  </button>
                </div>
              </div>

              {watching ? (
                <>
                  <PanoramaCreatorVideo
                    compact
                    panoramaVideoId={panId}
                    rmvVideoId={rmvVidId}
                    fallbackBlobUrl={blobUrl}
                    title={r.video_title || "Video"}
                    reviewMode={r.review_mode || "full"}
                    hookSeconds={r.hook_seconds || 10}
                    onTimeChange={(sec) => setWatchSeconds(sec)}
                  />
                  {!alreadyReviewed ? (
                    <div className="cta-row" style={{ marginBottom: "0.65rem" }}>
                      <input
                        aria-label="Timestamp note"
                        value={tsNoteDrafts[r.id] || ""}
                        onChange={(e) =>
                          setTsNoteDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                        placeholder={`Add note at ${Math.floor(watchSeconds / 60)}:${String(watchSeconds % 60).padStart(2, "0")}…`}
                        style={{
                          flex: "1 1 200px",
                          borderRadius: "0.75rem",
                          border: "1px solid rgba(102,148,174,0.34)",
                          padding: "0.45rem 0.65rem",
                          fontFamily: "inherit",
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => {
                          const note = String(tsNoteDrafts[r.id] || "").trim();
                          if (!note) return;
                          setTsListDrafts((prev) => ({
                            ...prev,
                            [r.id]: [...(prev[r.id] || []), { seconds: watchSeconds, note }],
                          }));
                          setTsNoteDrafts((prev) => ({ ...prev, [r.id]: "" }));
                        }}
                      >
                        + Tag {Math.floor(watchSeconds / 60)}:{String(watchSeconds % 60).padStart(2, "0")}
                      </button>
                    </div>
                  ) : null}
                  {(tsListDrafts[r.id] || []).length > 0 ? (
                    <div className="score-pills" style={{ marginBottom: "0.65rem" }}>
                      {(tsListDrafts[r.id] || []).map((t, idx) => (
                        <span key={idx} className="badge badge--warn">
                          {Math.floor(t.seconds / 60)}:{String(t.seconds % 60).padStart(2, "0")} — {t.note}{" "}
                          <button
                            type="button"
                            aria-label="Remove timestamp"
                            style={{
                              border: 0,
                              background: "transparent",
                              cursor: "pointer",
                              padding: "0 0 0 4px",
                              fontWeight: 700,
                            }}
                            onClick={() =>
                              setTsListDrafts((prev) => ({
                                ...prev,
                                [r.id]: (prev[r.id] || []).filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <CommentProtocolEmbed
                    targetUrl={
                      (r.video_id || r.videoId)
                        ? videoThreadTarget(r.video_id || r.videoId).id
                        : reviewRequestThreadTarget(r.id).id
                    }
                    shareUrl={
                      (r.video_id || r.videoId)
                        ? videoThreadTarget(r.video_id || r.videoId).id
                        : reviewRequestThreadTarget(r.id).id
                    }
                    compact
                    minHeight={360}
                    title={`Comment Protocol discussion for ${r.video_title || r.video_id}`}
                  />
                </>
              ) : null}

              {!alreadyReviewed ? (
                <div style={{ marginTop: "0.75rem" }}>
                  <div className="slider-grid">
                    {SCORE_DIMS.map((d) => (
                      <div key={d.key} className="field" style={{ marginBottom: 0 }}>
                        <label htmlFor={`sc-${r.id}-${d.key}`}>
                          {d.label}: <strong>{scores[d.key]}/5</strong>
                        </label>
                        <input
                          id={`sc-${r.id}-${d.key}`}
                          type="range"
                          min={1}
                          max={5}
                          value={scores[d.key]}
                          onChange={(e) =>
                            setScoreDrafts((prev) => ({
                              ...prev,
                              [r.id]: { ...scores, [d.key]: Number(e.target.value) },
                            }))
                          }
                        />
                      </div>
                    ))}
                  </div>

                  <div className="field" style={{ maxWidth: 260 }}>
                    <label htmlFor={`kw-${r.id}`}>Would you keep watching?</label>
                    <select
                      id={`kw-${r.id}`}
                      value={keep}
                      onChange={(e) =>
                        setKeepDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                    >
                      <option value="yes">Yes — hooked</option>
                      <option value="maybe">Maybe — needs tightening</option>
                      <option value="no">No — I would drop off</option>
                    </select>
                  </div>

                  <div className="field">
                    <label htmlFor={`body-${r.id}`}>Detailed feedback</label>
                    <textarea
                      id={`body-${r.id}`}
                      rows={3}
                      value={reviewDrafts[r.id] || ""}
                      onChange={(e) =>
                        setReviewDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      placeholder="What grabbed your attention, where did pacing drag, and what single edit would improve this cut most?"
                    />
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={submittingReviewId === r.id}
                    onClick={() => submitReview(r.id)}
                  >
                    {submittingReviewId === r.id ? "Submitting…" : "Submit review"}
                  </button>
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </section>
  );
}
