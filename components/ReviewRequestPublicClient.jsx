"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { ProtocolThread } from "@/components/ProtocolThread.jsx";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";

const DIMS = ["hook", "pacing", "clarity", "emotion", "conversion"];

export function ReviewRequestPublicClient({ requestId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [seekSec, setSeekSec] = useState(null);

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
          setError(j.error || "Review request not found.");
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
    return (
      <div className="site">
        <SiteHeader />
        <section className="panel">
          <h1>Unavailable</h1>
          <p className="msg error" role="alert">
            {error || "Review request not found."}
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
                  Bounty ${(Number(data.bounty.amount_cents || 0) / 100).toFixed(2)} ({data.bounty.status})
                </span>
              ) : null}
            </div>
          </div>
          <Link href="/dashboard" className="btn btn-primary btn-sm">
            Review in Studio
          </Link>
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
      </section>

      <section className="panel">
        <h2>Structured reviews ({data.reviews.length})</h2>
        {data.reviews.length === 0 ? (
          <p className="muted">No scored reviews yet.</p>
        ) : (
          data.reviews.map((r) => (
            <div key={r.id} className="item-card">
              <div className="item-card__head">
                <span className="muted">
                  <strong>{r.reviewerHandle || "reviewer"}</strong>
                  {r.keepWatching ? ` · Keep watching: ${r.keepWatching}` : ""}
                </span>
                <span className="badge badge--muted">
                  {r.commitmentStatus ? `on-chain: ${r.commitmentStatus}` : "off-chain proof"}
                </span>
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
          ))
        )}
      </section>

      <section className="panel">
        <h2>Comment Protocol thread</h2>
        <ProtocolThread
          requestId={requestId}
          reviews={data.reviews}
          allowInteract
          onProofSynced={() => void load()}
        />
      </section>
    </div>
  );
}
