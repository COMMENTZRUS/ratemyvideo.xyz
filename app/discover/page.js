"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { pickPanoramaPlaybackId } from "@/lib/panoramaMarket";

export default function DiscoverPage() {
  const [videos, setVideos] = useState([]);
  const [reviewers, setReviewers] = useState([]);
  const [err, setErr] = useState("");
  const [playingId, setPlayingId] = useState("");

  useEffect(() => {
    (async () => {
      setErr("");
      try {
        const [vRes, rRes] = await Promise.all([
          fetch("/api/discover/videos"),
          fetch("/api/discover/reviewers"),
        ]);
        const vj = await vRes.json().catch(() => ({}));
        const rj = await rRes.json().catch(() => ({}));
        if (!vRes.ok) setErr(vj.error || "Could not load videos");
        setVideos(vj.videos || []);
        setReviewers(rj.reviewers || []);
      } catch (e) {
        setErr(e?.message || "Load failed");
      }
    })();
  }, []);

  return (
    <div className="dashboard" style={{ maxWidth: 960, margin: "0 auto", padding: "1.5rem" }}>
      <nav className="nav-top" style={{ marginBottom: "1rem" }}>
        <Link href="/">Home</Link>
        {" · "}
        <Link href="/demo">Demo</Link>
        {" · "}
        <Link href="/dashboard">Dashboard</Link>
      </nav>
      <h1>Discover</h1>
      <p className="muted">
        Public videos creators opted into. Panorama-backed playback when registered; otherwise open the Blob link.
      </p>
      {err ? <p className="msg error">{err}</p> : null}

      <section className="panel" style={{ marginTop: "1rem" }}>
        <h2>Public videos</h2>
        {videos.length === 0 ? (
          <p className="muted">None yet — mark a video public from the dashboard platform panel.</p>
        ) : (
          <ul>
            {videos.map((v) => {
              const panoramaId = pickPanoramaPlaybackId(v);
              const canPlay = Boolean(panoramaId || v.id);
              return (
                <li key={v.id} style={{ marginBottom: "1rem" }}>
                  <strong>{v.title}</strong>
                  {canPlay ? (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="btn btn-secondary"
                        style={{ fontSize: "0.85rem" }}
                        onClick={() => setPlayingId((prev) => (prev === v.id ? "" : v.id))}
                      >
                        {playingId === v.id ? "Hide" : "Watch"}
                      </button>
                    </>
                  ) : v.blob_url ? (
                    <>
                      {" "}
                      <a href={v.blob_url} target="_blank" rel="noreferrer">
                        Open
                      </a>
                    </>
                  ) : null}
                  <div className="muted" style={{ fontSize: "0.85rem" }}>
                    {v.description}
                  </div>
                  {playingId === v.id ? (
                    <PanoramaCreatorVideo compact panoramaVideoId={panoramaId} rmvVideoId={v.id} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="panel" style={{ marginTop: "1rem" }}>
        <h2>Reviewer leaderboard</h2>
        {reviewers.length === 0 ? (
          <p className="muted">No reviewer stats yet.</p>
        ) : (
          <ol>
            {reviewers.map((r, i) => (
              <li key={r.user_id || i} style={{ marginBottom: "0.35rem" }}>
                {r.email || r.user_id} — {r.reviews_completed ?? 0} reviews · credibility{" "}
                {Number(r.credibility_score ?? 0).toFixed(1)}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
