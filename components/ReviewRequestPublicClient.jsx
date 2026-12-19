"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { ProtocolThread } from "@/components/ProtocolThread.jsx";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed.jsx";
import { UsdcTipButton } from "@/components/UsdcTipButton.jsx";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target";
import { distributeEscrowCents } from "@/lib/rmv/bountyScoring.js";

const DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

export function ReviewRequestPublicClient({ requestId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [seekSec, setSeekSec] = useState(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [rankedReviews, setRankedReviews] = useState([]);
  const [orderDirty, setOrderDirty] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [campaignNotice, setCampaignNotice] = useState(null);

  const canonicalShareUrl = reviewRequestThreadTarget(requestId).id;

  const load = useCallback(
    async (signal) => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/public`, {
          credentials: "include",
          signal,
        });
        const j = await res.json().catch(() => ({}));
        if (signal?.aborted) return;
        if (!res.ok) {
          setError(
            j.requiresAccessCode && j.videoId
              ? `LOCKED:${j.videoId}:${j.error || "This private campaign requires a one-time access code."}`
              : j.error || "Review request not found.",
          );
          return;
        }
        setData(j);
        setRankedReviews(Array.isArray(j.reviews) ? j.reviews : []);
        setOrderDirty(false);
      } catch (e) {
        if (!signal?.aborted) setError(e?.message || "Could not load review request.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [requestId],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const projectedPayoutCents = useMemo(() => {
    const bounty = data?.bounty;
    if (!bounty || !rankedReviews.length) return [];
    const netPoolCents = Number(bounty.net_pool_cents ?? bounty.amount_cents ?? 0);
    if (netPoolCents <= 0) return [];
    const maxWinners = Math.min(
      Math.max(1, Math.floor((rankedReviews.length * Number(bounty.min_top_percentile || 10)) / 100)),
      netPoolCents,
    );
    return distributeEscrowCents(netPoolCents, maxWinners, bounty.split_mode || "equal");
  }, [data?.bounty, rankedReviews.length]);

  function moveReview(index, delta) {
    setRankedReviews((prev) => {
      const nextIndex = index + delta;
      if (nextIndex < 0 || nextIndex >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(index, 1);
      copy.splice(nextIndex, 0, moved);
      return copy;
    });
    setOrderDirty(true);
    setCampaignNotice(null);
  }

  async function saveRanking() {
    if (!rankedReviews.length) return;
    setSavingOrder(true);
    setCampaignNotice(null);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/ranking`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderedReviewIds: rankedReviews.map((r) => r.id) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCampaignNotice({ type: "error", text: j.error || "Could not save ranking." });
      } else {
        setOrderDirty(false);
        setCampaignNotice({
          type: "ok",
          text: "Creator ranking saved. Click Finish Campaign whenever you are ready to distribute the prize pool.",
        });
      }
    } catch (e) {
      setCampaignNotice({ type: "error", text: e?.message || "Could not save ranking." });
    } finally {
      setSavingOrder(false);
    }
  }

  async function finishCampaign() {
    if (!rankedReviews.length) return;
    setFinishing(true);
    setCampaignNotice(null);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ orderedReviewIds: rankedReviews.map((r) => r.id) }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setCampaignNotice({ type: "error", text: j.error || "Could not finish campaign." });
      } else {
        setOrderDirty(false);
        setCampaignNotice({
          type: "ok",
          text: `Campaign finished! Distributed $${(Number(j.netPayoutCents || 0) / 100).toFixed(2)} USDC across ${j.winnerCount} winning commenter${j.winnerCount === 1 ? "" : "s"}.`,
        });
        await load();
      }
    } catch (e) {
      setCampaignNotice({ type: "error", text: e?.message || "Could not finish campaign." });
    } finally {
      setFinishing(false);
    }
  }

  if (loading) {
    return (
      <div className="site">
        <SiteHeader />
        <p className="muted">Loading review request…</p>
      </div>
    );
  }

  if (error || !data) {
    const lockedMatch = String(error || "").match(/^LOCKED:([^:]+):(.*)$/);
    return (
      <div className="site">
        <SiteHeader />
        <section className="panel">
          <h1>{lockedMatch ? "Private Video — Access Code Required" : "Unavailable"}</h1>
          <p className="msg error" role="alert">
            {lockedMatch ? lockedMatch[2] : error || "Review request not found."}
          </p>
          <div className="cta-row" style={{ marginTop: "0.75rem" }}>
            {lockedMatch ? (
              <Link
                href={`/videos/${encodeURIComponent(lockedMatch[1])}`}
                className="btn btn-primary"
              >
                Enter One-Time Access Code →
              </Link>
            ) : null}
            <Link href="/discover" className="btn btn-secondary">
              Browse Discover
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const req = data.request;

  return (
    <div className="site">
      <SiteHeader />
      <section className="hero section">
        <div className="item-card__head">
          <div>
            <h1 style={{ marginBottom: "0.4rem" }}>{req.title || "Review request"}</h1>
            <div className="cta-row" style={{ marginBottom: "0.5rem" }}>
              <span className={req.status === "open" ? "badge badge--ok" : "badge badge--muted"}>
                {req.status}
              </span>
              <span className="badge">
                {req.reviewMode === "hook" ? `Hook clip (${req.hookSeconds}s)` : "Full video"}
              </span>
              <span className="badge">
                {data.reviews.length} / {req.reviewerTarget || 10} reviews
              </span>
              {data.bounty ? (
                <span className="badge badge--warn">
                  Bounty $
                  {(
                    Number(data.bounty.net_pool_cents ?? data.bounty.amount_cents ?? 0) / 100
                  ).toFixed(2)}{" "}
                  {data.bounty.asset || "USDC"} net · Top {data.bounty.min_top_percentile || 20}% (
                  {data.bounty.status})
                </span>
              ) : null}
            </div>
          </div>
          <div className="cta-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={async () => {
                if (typeof navigator === "undefined" || !navigator.clipboard) return;
                try {
                  await navigator.clipboard.writeText(canonicalShareUrl);
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1800);
                } catch {
                  // ignore clipboard errors
                }
              }}
            >
              {copiedLink ? "Share link copied ✓" : "Copy share link"}
            </button>
            {req.videoId ? (
              <Link
                href={`/videos/${encodeURIComponent(req.videoId)}`}
                className="btn btn-secondary btn-sm"
              >
                Video page
              </Link>
            ) : null}
            <Link href="/dashboard" className="btn btn-primary btn-sm">
              Review in Studio
            </Link>
          </div>
        </div>

        {req.brief ? <p className="lede">{req.brief}</p> : null}

        {req.panoramaVideoId || req.blobUrl ? (
          <PanoramaCreatorVideo
            panoramaVideoId={req.panoramaVideoId || ""}
            rmvVideoId={req.videoId || ""}
            fallbackBlobUrl={req.blobUrl || ""}
            title={req.title || "Video"}
            reviewMode={req.reviewMode || "full"}
            hookSeconds={req.hookSeconds || 10}
            seekToSeconds={seekSec}
          />
        ) : null}

        <CommentProtocolEmbed
          targetUrl={canonicalShareUrl}
          shareUrl={canonicalShareUrl}
          minHeight={440}
          title={`Comment Protocol discussion for ${req.title || "Review request"}`}
        />
      </section>

      <section className="panel">
        <div className="item-card__head" style={{ alignItems: "flex-start", gap: "0.75rem" }}>
          <div>
            <h2 style={{ marginBottom: "0.25rem" }}>
              AI-Ranked Feedback ({rankedReviews.length})
            </h2>
            <p className="muted" style={{ margin: 0, fontSize: "0.86rem" }}>
              Pre-ranked by AI analysis of relevance &amp; user effort.{" "}
              {data.isOwner && data.bounty?.status !== "settled"
                ? "As the creator, you have the final say—re-rank comments by helpfulness before clicking Finish Campaign."
                : "Creators can re-rank comments before finishing the campaign to distribute the prize pool."}
            </p>
          </div>
          {data.isOwner && rankedReviews.length > 0 && data.bounty?.status !== "settled" ? (
            <div className="cta-row">
              {orderDirty ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savingOrder || finishing}
                  onClick={saveRanking}
                >
                  {savingOrder ? "Saving…" : "Save ranking"}
                </button>
              ) : null}
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={finishing || savingOrder}
                onClick={finishCampaign}
              >
                {finishing ? "Finishing…" : "Finish Campaign & Distribute Pool"}
              </button>
            </div>
          ) : null}
        </div>

        {campaignNotice ? (
          <p
            className={campaignNotice.type === "error" ? "msg error" : "msg ok"}
            role={campaignNotice.type === "error" ? "alert" : "status"}
            style={{ marginTop: "0.75rem" }}
          >
            {campaignNotice.text}
          </p>
        ) : null}

        {rankedReviews.length === 0 ? (
          <p className="muted" style={{ marginTop: "0.75rem" }}>
            No scored reviews yet.
          </p>
        ) : (
          rankedReviews.map((r, idx) => {
            const shareCents = projectedPayoutCents[idx] || 0;
            const canReorder = Boolean(data.isOwner && data.bounty?.status !== "settled");
            return (
              <div key={r.id} className="item-card" style={{ marginTop: "0.75rem" }}>
                <div className="item-card__head">
                  <span className="muted" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                    <span className="badge badge--ok">#{idx + 1}</span>
                    <strong>{r.reviewerHandle || "reviewer"}</strong>
                    {typeof r.aiScore === "number" ? (
                      <span className="badge">AI score {Math.round(r.aiScore * 100)}/100</span>
                    ) : null}
                    {shareCents > 0 ? (
                      <span className="badge badge--warn">
                        Est. ${(shareCents / 100).toFixed(2)} {data.bounty?.asset || "USDC"}
                      </span>
                    ) : null}
                    {r.keepWatching ? ` · Keep watching: ${r.keepWatching}` : ""}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {canReorder ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={idx === 0 || savingOrder || finishing}
                          onClick={() => moveReview(idx, -1)}
                          aria-label={`Move ${r.reviewerHandle || "review"} up`}
                          title="Move rank up"
                        >
                          ▲
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={idx === rankedReviews.length - 1 || savingOrder || finishing}
                          onClick={() => moveReview(idx, 1)}
                          aria-label={`Move ${r.reviewerHandle || "review"} down`}
                          title="Move rank down"
                        >
                          ▼
                        </button>
                      </>
                    ) : null}
                    {r.reviewerUserId ? (
                      <UsdcTipButton
                        recipientUserId={r.reviewerUserId}
                        recipientHandle={r.reviewerHandle || "reviewer"}
                        videoId={req.videoId || ""}
                        reviewId={r.id}
                        buttonLabel="💰 Tip"
                        compact
                      />
                    ) : null}
                    {data.isOwner && r.reviewerUserId ? (
                      <Link
                        href={`/profile?dm=${encodeURIComponent(r.reviewerUserId)}${
                          req.videoId ? `&video=${encodeURIComponent(req.videoId)}` : ""
                        }`}
                        className="btn btn-sm btn-secondary"
                        title="Send a direct message or private video invite"
                      >
                        ✉ Message
                      </Link>
                    ) : null}
                    <span className="badge badge--muted">
                      {r.commitmentStatus ? `on-chain: ${r.commitmentStatus}` : "off-chain proof"}
                    </span>
                  </div>
                </div>
                {r.scores ? (
                  <div className="score-pills">
                    {DIMS.map((d) =>
                      r.scores[d] ? (
                        <span key={d} className="badge">
                          {d}: {r.scores[d]}/5
                        </span>
                      ) : null,
                    )}
                  </div>
                ) : null}
                <p style={{ margin: "0.35rem 0 0", whiteSpace: "pre-wrap" }}>{r.body}</p>
                {Array.isArray(r.timestamps) && r.timestamps.length > 0 ? (
                  <div className="score-pills" style={{ marginTop: "0.45rem" }}>
                    {r.timestamps.map((t, ti) => {
                      const mm = Math.floor((t.seconds || 0) / 60);
                      const ss = String((t.seconds || 0) % 60).padStart(2, "0");
                      return (
                        <button
                          key={ti}
                          type="button"
                          className="btn btn-sm btn-secondary"
                          onClick={() => setSeekSec(Number(t.seconds || 0))}
                        >
                          ▶ {mm}:{ss} — {t.note}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </section>

      <section className="panel">
        <h2>Comment Protocol thread</h2>
        <ProtocolThread
          requestId={requestId}
          reviews={rankedReviews}
          allowInteract
          onProofSynced={() => void load()}
        />
      </section>
    </div>
  );
}
