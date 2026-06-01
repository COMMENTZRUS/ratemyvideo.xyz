"use client";

import { useEffect, useState } from "react";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { fetchVideoPlayback, fetchVideoPlaybackByRmvId } from "@/lib/panoramaMarket";

export default function PanoramaDemoPlayer() {
  const [mode, setMode] = useState("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const rmv = await fetchVideoPlaybackByRmvId("showcase");
      if (cancelled) return;
      if (rmv) {
        setMode("rmv-showcase");
        return;
      }
      const topnews = await fetchVideoPlayback("cv_topnews_crypto_intro");
      if (cancelled) return;
      setMode(topnews ? "topnews-fallback" : "none");
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (mode === "loading") {
    return <p className="muted">Loading Panorama playback…</p>;
  }
  if (mode === "rmv-showcase") {
    return <PanoramaCreatorVideo rmvVideoId="showcase" compact />;
  }
  if (mode === "topnews-fallback") {
    return (
      <>
        <p className="muted" style={{ marginBottom: 8 }}>
          Using TopNews pilot video until <code>cv_rmv_showcase</code> is live on market-api.
        </p>
        <PanoramaCreatorVideo panoramaVideoId="cv_topnews_crypto_intro" compact />
      </>
    );
  }
  return <p className="muted">Panorama playback unavailable — check NEXT_PUBLIC_PANORAMA_MARKET_API.</p>;
}
