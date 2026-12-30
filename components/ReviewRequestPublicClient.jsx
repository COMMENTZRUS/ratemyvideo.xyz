"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { VideoCommentPool } from "@/components/VideoCommentPool";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";

export function ReviewRequestPublicClient({ requestId }) {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [seekSec, setSeekSec] = useState(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingVideo, setDeletingVideo] = useState(false);
  const [deleteError, setDeleteError] = useState("");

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
  const canonicalThreadUrl = req.videoId ? videoThreadTarget(req.videoId).id : canonicalShareUrl;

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
                {data.reviews.length} / {req.reviewerTarget || 10} comments
              </span>
              {data.bounty ? (
                <span className="badge badge--warn">
                  Pool $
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
              Open Studio
            </Link>
            {data.isOwner && req.videoId ? (
              confirmDelete ? (
                <>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={deletingVideo}
                    onClick={async () => {
                      setDeletingVideo(true);
                      setDeleteError("");
                      try {
                        const res = await fetch(`/api/videos/${encodeURIComponent(req.videoId)}`, {
                          method: "DELETE",
                          credentials: "include",
                        });
                        const j = await res.json().catch(() => ({}));
                        if (!res.ok) {
                          setDeleteError(j.error || "Could not delete video.");
                          return;
                        }
                        router.push("/?view=mine");
                        router.refresh();
                      } catch (err) {
                        setDeleteError(err?.message || "Could not delete video.");
                      } finally {
                        setDeletingVideo(false);
                      }
                    }}
                  >
                    {deletingVideo ? "Deleting…" : "Confirm delete"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={deletingVideo}
                    onClick={() => {
                      setConfirmDelete(false);
                      setDeleteError("");
                    }}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() => {
                    setConfirmDelete(true);
                    setDeleteError("");
                  }}
                >
                  Delete video
                </button>
              )
            ) : null}
          </div>
        </div>

        {deleteError ? (
          <p className="msg error" role="alert" style={{ marginBottom: "0.75rem" }}>
            {deleteError}
          </p>
        ) : null}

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
      </section>

      <VideoCommentPool
        requestId={requestId}
        videoId={req.videoId || ""}
        videoTitle={req.title || "Video"}
        shareUrl={canonicalThreadUrl}
        isOwner={Boolean(data.isOwner)}
        bounty={data.bounty}
        initialReviews={Array.isArray(data.reviews) ? data.reviews : []}
        onSeekSeconds={(sec) =>
          setSeekSec((prev) => ({ seconds: Number(sec) || 0, nonce: (prev?.nonce || 0) + 1 }))
        }
        onPoolChanged={() => void load()}
      />
    </div>
  );
}
