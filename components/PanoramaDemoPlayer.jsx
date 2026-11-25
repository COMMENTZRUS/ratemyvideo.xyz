"use client";

import { useEffect, useState } from "react";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { fetchVideoPlayback, fetchVideoPlaybackByRmvId } from "@/lib/panoramaMarket";

export default function PanoramaDemoPlayer() {
  const [state, setState] = useState({ status: "loading", manifest: null, isFallback: false });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const rmv = await fetchVideoPlaybackByRmvId("showcase");
      if (cancelled) return;
      if (rmv) {
        setState({ status: "ready", manifest: rmv, isFallback: false });
        return;
      }
      const fallback = await fetchVideoPlayback("cv_topnews_crypto_intro");
      if (cancelled) return;
      if (fallback) {
        setState({ status: "ready", manifest: fallback, isFallback: true });
      } else {
        setState({ status: "unavailable", manifest: null, isFallback: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.status === "loading") {
    return <p className="muted">Loading Panorama demo playback…</p>;
  }
  if (state.status === "ready" && state.manifest) {
    return (
      <>
        {state.isFallback ? (
          <p className="muted" style={{ marginBottom: 8 }}>
            Showing sample catalog video while the showcase clip is syncing.
          </p>
        ) : null}
        <PanoramaCreatorVideo initialManifest={state.manifest} compact />
      </>
    );
  }
  return <p className="muted">Sample playback is currently unavailable.</p>;
}
