"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import { videoThreadTarget } from "@/lib/commentProtocol/target";
import { EVM_CHAIN_CONFIG } from "@/lib/revenue/splitter";

function formatBountyRail(bounty) {
  if (!bounty) return "";
  if (bounty.chain_family === "evm") {
    const cfg = EVM_CHAIN_CONFIG[Number(bounty.chain_id || 84532)];
    return `${cfg?.name || "Ethereum / Base"} ERC20 USDC`;
  }
  const net = bounty.network === "mainnet-beta" ? "Mainnet" : "Devnet";
  return bounty.asset === "SOL" ? `Solana SOL (${net})` : `Solana SPL USDC (${net})`;
}

export function VideoPublicClient({ videoId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const canonicalShareUrl = videoThreadTarget(videoId).id;

  const load = useCallback(
    async (signal) => {
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/public`, {
          credentials: "include",
          signal,
        });
        const j = await res.json().catch(() => ({}));
        if (signal?.aborted) return;
        if (!res.ok) {
          setError(j.error || "Video not found or private.");
          return;
        }
        setData(j);
      } catch (e) {
        if (!signal?.aborted) setError(e?.message || "Could not load video.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [videoId],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  async function copyShareLink() {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(data?.shareUrl || canonicalShareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  if (loading) {
    return (
      <div className="site">
        <SiteHeader />
        <p className="muted">Loading video…</p>
      </div>
    );
  }

  if (error || !data?.video) {
    return (
      <div className="site">
        <SiteHeader />
        <section className="panel">
          <h1>Video unavailable</h1>
          <p className="msg error" role="alert">
            {error || "Video not found."}
          </p>
          <p style={{ marginTop: "0.75rem" }}>
            <Link href="/discover" className="btn btn-secondary">
              Browse Discover
            </Link>
          </p>
        </section>
      </div>
    );
  }

  const video = data.video;
  const openRequests = (data.reviewRequests || []).filter((r) => r.status === "open");
  const shareUrl = data.shareUrl || canonicalShareUrl;

  return (
    <div className="site">
      <SiteHeader />
      <section className="hero section">
        <div className="item-card__head">
          <div>
            <h1 style={{ marginBottom: "0.4rem" }}>{video.title}</h1>
            <div className="cta-row" style={{ marginBottom: "0.5rem" }}>
              <span className={video.isPublic ? "badge badge--ok" : "badge badge--warn"}>
                {video.isPublic ? "Public video link" : "Private preview"}
              </span>
              {video.creatorHandle ? (
                <span className="badge">by {video.creatorHandle}</span>
              ) : null}
              {openRequests.length > 0 ? (
                <span className="badge badge--ok">
                  {openRequests.length} open review{" "}
                  {openRequests.length === 1 ? "request" : "requests"}
                </span>
              ) : null}
              {data.bounty ? (
                <span className="badge badge--warn">
                  Bounty ${(Number(data.bounty.amount_cents || 0) / 100).toFixed(2)}{" "}
                  {data.bounty.asset || "USDC"} ·{" "}
                  {data.bounty.split_mode === "weighted" ? "Weighted (3× → 1/3×)" : "Equal split"} (
                  {data.bounty.status})
                </span>
              ) : null}
            </div>
          </div>
          <div className="cta-row">
            <button type="button" className="btn btn-primary btn-sm" onClick={copyShareLink}>
              {copied ? "Share link copied ✓" : "Copy share link"}
            </button>
            {openRequests[0] ? (
              <Link
                href={`/review-requests/${encodeURIComponent(openRequests[0].id)}`}
                className="btn btn-secondary btn-sm"
              >
                Structured review page
              </Link>
            ) : (
              <Link href="/dashboard" className="btn btn-secondary btn-sm">
                Open Studio
              </Link>
            )}
          </div>
        </div>

        {!video.isPublic && data.isOwner && openRequests.length === 0 ? (
          <p className="muted" style={{ marginTop: 0, fontSize: "0.86rem" }}>
            Only you can view this link while the video is private. Click{" "}
            <strong>Publish to Discover</strong> in Studio to share it publicly.
          </p>
        ) : null}

        {video.description ? <p className="lede">{video.description}</p> : null}

        {data.bounty ? (
          <div className="summary-box" style={{ marginBottom: "0.85rem" }}>
            <strong>
              Commenter Bounty: $
              {(
                Number(data.bounty.net_pool_cents ?? data.bounty.amount_cents ?? 0) / 100
              ).toFixed(2)}{" "}
              {data.bounty.asset || "USDC"} payout pool
            </strong>{" "}
            (${(Number(data.bounty.amount_cents || 0) / 100).toFixed(2)} gross ·{" "}
            {((Number(data.bounty.platform_fee_bps ?? 350)) / 100).toFixed(1)}% platform fee) ·{" "}
            {formatBountyRail(data.bounty)} · Split among top{" "}
            <strong>{data.bounty.min_top_percentile || 20}%</strong> of commenters{" "}
            <span className={data.bounty.status === "funded" ? "badge badge--ok" : "badge badge--muted"}>
              {data.bounty.status}
            </span>
            {data.bounty.terms_note ? (
              <p className="muted" style={{ margin: "0.3rem 0 0", fontSize: "0.86rem" }}>
                Terms: {data.bounty.terms_note}
              </p>
            ) : null}
          </div>
        ) : null}

        {video.panoramaVideoId || video.blobUrl ? (
          <PanoramaCreatorVideo
            panoramaVideoId={video.panoramaVideoId || ""}
            rmvVideoId={video.id}
            fallbackBlobUrl={video.blobUrl || ""}
            title={video.title}
          />
        ) : null}

        {openRequests.length > 0 ? (
          <div style={{ marginTop: "0.75rem" }}>
            <p className="muted" style={{ margin: "0 0 0.4rem", fontSize: "0.85rem" }}>
              Active peer review requests for this video:
            </p>
            <div className="cta-row">
              {openRequests.map((r) => (
                <Link
                  key={r.id}
                  href={`/review-requests/${encodeURIComponent(r.id)}`}
                  className="btn btn-sm btn-secondary"
                >
                  {r.reviewMode === "hook" ? `Hook review (${r.hookSeconds}s)` : "Full review"} ↗
                </Link>
              ))}
            </div>
          </div>
        ) : null}
      </section>

      <section className="panel">
        <h2 style={{ marginBottom: "0.25rem" }}>Comments</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: "0.86rem" }}>
          Embedded automatically via Comment Protocol — share this link anywhere and comments stay
          synced across RateMyVideo, Comment Protocol, and the browser extension.
        </p>
        <CommentProtocolEmbed
          targetUrl={shareUrl}
          shareUrl={shareUrl}
          minHeight={480}
          title={`Comment Protocol discussion for ${video.title}`}
        />
      </section>
    </div>
  );
}
