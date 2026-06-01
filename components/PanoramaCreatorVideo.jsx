"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emitPanoramaVideoMilestone,
  fetchVideoPlayback,
  fetchVideoPlaybackByRmvId,
  getPanoramaPlacementId,
  getPanoramaPublisherId,
} from "@/lib/panoramaMarket";

const MILESTONES = [
  { m: "q25", at: 0.25 },
  { m: "q50", at: 0.5 },
  { m: "q75", at: 0.75 },
  { m: "complete", at: 0.995 },
];

/**
 * @param {{ panoramaVideoId?: string, rmvVideoId?: string, publisherId?: string, placementId?: string, compact?: boolean }} props
 */
export default function PanoramaCreatorVideo({
  panoramaVideoId = "",
  rmvVideoId = "",
  publisherId = getPanoramaPublisherId(),
  placementId = getPanoramaPlacementId(),
  compact = false,
}) {
  const videoRef = useRef(null);
  const adStartedAt = useRef(0);
  const fired = useRef(new Set());
  const playedSlotIds = useRef(new Set());
  const contentResumeAt = useRef(0);
  const correlationId = useMemo(
    () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `corr_${Date.now()}`),
    [],
  );

  const [manifest, setManifest] = useState(null);
  const [phase, setPhase] = useState("loading");
  const [error, setError] = useState(null);
  const [activeSlot, setActiveSlot] = useState(null);
  const [adElapsedSec, setAdElapsedSec] = useState(0);

  const adPolicy = manifest?.adPolicy || {
    skipAfterSec: 5,
    maxAdDurationSec: 120,
    defaultMidrollAtPercent: 0.5,
  };

  const slotsByType = useMemo(() => {
    const slots = manifest?.adSlots || [];
    return {
      preroll: slots.filter((s) => s.slotType === "preroll"),
      midroll: slots.filter((s) => s.slotType === "midroll"),
      postroll: slots.filter((s) => s.slotType === "postroll"),
    };
  }, [manifest]);

  const startAd = useCallback((slot) => {
    fired.current.clear();
    adStartedAt.current = Date.now();
    setAdElapsedSec(0);
    setActiveSlot(slot);
    setPhase("ad");
  }, []);

  const startContent = useCallback((resumeAt = 0) => {
    contentResumeAt.current = resumeAt;
    setActiveSlot(null);
    setPhase("content");
    fired.current.clear();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let data = null;
      if (panoramaVideoId) {
        data = await fetchVideoPlayback(panoramaVideoId);
      } else if (rmvVideoId) {
        data = await fetchVideoPlaybackByRmvId(rmvVideoId);
      }
      if (cancelled) return;
      if (!data) {
        setError("Playback unavailable");
        setPhase("error");
        return;
      }
      setManifest(data);
      const preroll = data.adSlots?.find((s) => s.slotType === "preroll");
      if (preroll) startAd(preroll);
      else startContent(0);
    })();
    return () => {
      cancelled = true;
    };
  }, [panoramaVideoId, rmvVideoId, startAd, startContent]);

  const emitMilestone = useCallback(
    async (slot, milestone, ctx) => {
      if (!manifest) return;
      const key = `${slot.slotId}:${milestone}`;
      if (fired.current.has(key)) return;
      const result = await emitPanoramaVideoMilestone({
        placementId: slot.placementId || placementId,
        publisherId: manifest.creatorId || publisherId,
        campaignId: slot.campaignId || "",
        creativeId: slot.creativeId,
        videoId: manifest.videoId,
        slotId: slot.slotId,
        slotType: slot.slotType,
        milestone,
        correlationId,
        context: ctx,
      });
      if (result.ok) fired.current.add(key);
    },
    [manifest, placementId, publisherId, correlationId],
  );

  const finishAd = useCallback(() => {
    if (!activeSlot) return;
    playedSlotIds.current.add(activeSlot.slotId);
    if (activeSlot.slotType === "preroll" || activeSlot.slotType === "midroll") {
      startContent(contentResumeAt.current);
    } else {
      setPhase("done");
      setActiveSlot(null);
    }
  }, [activeSlot, startContent]);

  const onAdTime = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !activeSlot || phase !== "ad") return;
    const elapsed = (Date.now() - adStartedAt.current) / 1000;
    setAdElapsedSec(elapsed);
    if (adPolicy.maxAdDurationSec > 0 && elapsed >= adPolicy.maxAdDurationSec) {
      finishAd();
      return;
    }
    if (!v.duration || !Number.isFinite(v.duration)) return;
    const p = v.currentTime / v.duration;
    for (const { m, at } of MILESTONES) {
      if (p >= at) await emitMilestone(activeSlot, m, { currentTime: v.currentTime, duration: v.duration });
    }
  }, [activeSlot, phase, adPolicy.maxAdDurationSec, emitMilestone, finishAd]);

  const onContentTime = useCallback(() => {
    const v = videoRef.current;
    if (!v || phase !== "content" || !manifest || !v.duration) return;
    const progress = v.currentTime / v.duration;
    for (const slot of slotsByType.midroll) {
      if (playedSlotIds.current.has(slot.slotId)) continue;
      const at = slot.midrollAtPercent ?? adPolicy.defaultMidrollAtPercent ?? 0.5;
      if (progress >= at) {
        contentResumeAt.current = v.currentTime;
        v.pause();
        startAd(slot);
        break;
      }
    }
  }, [phase, manifest, slotsByType.midroll, adPolicy.defaultMidrollAtPercent, startAd]);

  const onVideoEnded = useCallback(() => {
    if (phase === "ad") {
      finishAd();
      return;
    }
    if (phase === "content") {
      const postroll = slotsByType.postroll.find((s) => !playedSlotIds.current.has(s.slotId));
      if (postroll) startAd(postroll);
      else setPhase("done");
    }
  }, [phase, finishAd, slotsByType.postroll, startAd]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v || phase !== "content") return;
    if (contentResumeAt.current > 0) {
      v.currentTime = contentResumeAt.current;
      contentResumeAt.current = 0;
    }
    void v.play().catch(() => undefined);
  }, [phase, activeSlot?.slotId]);

  if (phase === "loading") {
    return <div style={{ padding: compact ? 6 : 12, fontSize: 12, color: "#888" }}>Loading video…</div>;
  }

  if (phase === "error" || !manifest) {
    if (error) {
      return <div style={{ padding: compact ? 6 : 12, fontSize: 12, color: "#f87171" }}>{error}</div>;
    }
    return null;
  }

  if (phase === "done") {
    return null;
  }

  const isAd = phase === "ad" && activeSlot;
  const sources = isAd && activeSlot.creative?.sources?.length ? activeSlot.creative.sources : manifest.sources;
  const canSkip = isAd && adElapsedSec >= adPolicy.skipAfterSec;

  return (
    <div
      style={{
        margin: compact ? "8px 0" : "12px 0 16px",
        maxWidth: compact ? 420 : 640,
        border: "1px solid #333",
        borderRadius: 8,
        overflow: "hidden",
        background: "#111",
      }}
    >
      <div style={{ padding: "4px 8px", fontSize: 10, color: "#ccc", background: "#222" }}>
        {isAd ? `Ad · ${activeSlot.creative?.title || activeSlot.slotType}` : manifest.title}
        {canSkip ? (
          <button type="button" onClick={finishAd} style={{ float: "right", fontSize: 10, cursor: "pointer" }}>
            Skip ad
          </button>
        ) : null}
      </div>
      <video
        key={`${phase}-${activeSlot?.slotId || "content"}`}
        ref={videoRef}
        style={{ width: "100%", display: "block", background: "#000" }}
        controls
        autoPlay
        muted={Boolean(isAd)}
        playsInline
        onTimeUpdate={() => {
          if (phase === "ad") void onAdTime();
          if (phase === "content") onContentTime();
        }}
        onEnded={onVideoEnded}
      >
        {sources.map((s) => (
          <source key={s.src} src={s.src} type={s.type} />
        ))}
      </video>
    </div>
  );
}
