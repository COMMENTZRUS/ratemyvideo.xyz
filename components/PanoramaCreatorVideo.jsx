"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emitPanoramaVideoMilestone,
  fetchVideoPlayback,
  fetchVideoPlaybackByRmvId,
  getPanoramaPlacementId,
  getPanoramaPublisherId,
  resolvePanoramaAssetUrl,
} from "@/lib/panoramaMarket";
import { hookClipUrl } from "@/lib/rmv/hookClip";
import {
  canonicalYouTubeWatchUrl,
  extractYouTubeVideoId,
  youtubeEmbedUrl,
} from "@/lib/videoSource";

const MILESTONES = [
  { m: "q25", at: 0.25 },
  { m: "q50", at: 0.5 },
  { m: "q75", at: 0.75 },
  { m: "complete", at: 0.995 },
];

function isSafeHttp(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("\\\\")) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /^\/api\/videos\/[^/?#\\]+\/media(?:[?#]|$)/i.test(trimmed);
}

function isHlsSource(url) {
  if (typeof url !== "string") return false;
  const clean = url.trim().split("?")[0].split("#")[0].toLowerCase();
  return clean.endsWith(".m3u8");
}

function buildFallbackManifest({ fallbackBlobUrl, title, reviewMode, hookSeconds }) {
  if (!isSafeHttp(fallbackBlobUrl)) return null;
  const trimmed = fallbackBlobUrl.trim();
  const hls = isHlsSource(trimmed);
  const src =
    reviewMode === "hook" && !hls ? hookClipUrl(trimmed, hookSeconds) || trimmed : trimmed;
  return {
    videoId: "direct-blob",
    title: title || "Video",
    sources: [{ src, type: hls ? "application/vnd.apple.mpegurl" : "video/mp4" }],
    adSlots: [],
    isDirectFallback: true,
  };
}

function parseSeekRequest(seekToSeconds) {
  if (seekToSeconds == null) return null;
  if (typeof seekToSeconds === "object") {
    const sec = Number(seekToSeconds.seconds);
    if (!Number.isFinite(sec) || sec < 0) return null;
    const nonce = seekToSeconds.nonce ?? "";
    return { seconds: sec, key: `${sec}:${nonce}` };
  }
  const sec = Number(seekToSeconds);
  if (!Number.isFinite(sec) || sec < 0) return null;
  return { seconds: sec, key: `${sec}` };
}

function YouTubePlayerFrame({
  videoId,
  title = "",
  reviewMode = "full",
  hookSeconds = 10,
  compact = false,
  seekToSeconds = null,
}) {
  const isHookMode = reviewMode === "hook";
  const hookLimit = Math.min(120, Math.max(3, Number(hookSeconds) || 10));
  const parsedSeek = parseSeekRequest(seekToSeconds);
  const embedSrc = youtubeEmbedUrl(videoId, {
    reviewMode,
    hookSeconds: hookLimit,
    startSeconds: parsedSeek ? parsedSeek.seconds : null,
  });
  const watchHref = canonicalYouTubeWatchUrl(videoId);

  return (
    <div
      style={{
        margin: compact ? "0.5rem 0" : "0.75rem 0 1rem",
        maxWidth: compact ? 520 : 720,
        border: "1px solid rgba(102, 148, 174, 0.35)",
        borderRadius: 12,
        overflow: "hidden",
        background: "#111820",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          padding: "0.4rem 0.7rem",
          fontSize: "0.78rem",
          color: "#dbe8f2",
          background: "#1c2a36",
        }}
      >
        <span>
          YouTube · {title || "Video"}
          {isHookMode ? ` · Hook clip (0:00–0:${String(hookLimit).padStart(2, "0")})` : ""}
        </span>
        <a
          href={watchHref}
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: "#93d5ff", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}
        >
          YouTube ↗
        </a>
      </div>
      <div style={{ position: "relative", width: "100%", aspectRatio: "16 / 9", background: "#000" }}>
        <iframe
          key={`${videoId}-${parsedSeek ? parsedSeek.key : "init"}-${reviewMode}-${hookLimit}`}
          src={embedSrc}
          title={title || "YouTube video"}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", border: 0 }}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      </div>
    </div>
  );
}

/**
 * Resilient creator video player:
 * - Renders official privacy-enhanced YouTube embeds when fallbackBlobUrl is a YouTube link
 * - Tries Panorama playback (panoramaVideoId -> rmvVideoId -> initialManifest)
 * - Seamlessly falls back to direct Vercel Blob playback if Panorama is unavailable
 * - Enforces hook-only window (`reviewMode === "hook"`, `hookSeconds`)
 * - Never unmounts on end (shows Replay button)
 * - Auto-skips ads on media error so broken ad creatives never deadlock playback
 */
export default function PanoramaCreatorVideo(props) {
  const youtubeId = extractYouTubeVideoId(props.fallbackBlobUrl);
  if (youtubeId) {
    return (
      <YouTubePlayerFrame
        videoId={youtubeId}
        title={props.title}
        reviewMode={props.reviewMode}
        hookSeconds={props.hookSeconds}
        compact={props.compact}
        seekToSeconds={props.seekToSeconds}
      />
    );
  }
  return <PanoramaCreatorVideoInner {...props} />;
}

function PanoramaCreatorVideoInner({
  panoramaVideoId = "",
  rmvVideoId = "",
  fallbackBlobUrl = "",
  title = "",
  reviewMode = "full",
  hookSeconds = 10,
  initialManifest = null,
  publisherId = getPanoramaPublisherId(),
  placementId = getPanoramaPlacementId(),
  compact = false,
  onTimeChange = null,
  seekToSeconds = null,
}) {
  const videoRef = useRef(null);
  const adElapsedRef = useRef(0);
  const lastAdTickRef = useRef(0);
  const fired = useRef(new Set());
  const playedSlotIds = useRef(new Set());
  const contentResumeAt = useRef(0);
  const lastSeekKeyRef = useRef(null);
  const correlationId = useMemo(
    () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `corr_${Date.now()}`),
    [],
  );

  const [manifest, setManifest] = useState(initialManifest);
  const [phase, setPhase] = useState(initialManifest ? "content" : "loading");
  const [error, setError] = useState(null);
  const [activeSlot, setActiveSlot] = useState(null);
  const [adElapsedSec, setAdElapsedSec] = useState(0);
  const [hookEnded, setHookEnded] = useState(false);

  const isHookMode = reviewMode === "hook";
  const hookLimit = Math.min(120, Math.max(3, Number(hookSeconds) || 10));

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
    adElapsedRef.current = 0;
    lastAdTickRef.current = 0;
    setAdElapsedSec(0);
    setActiveSlot(slot);
    setPhase("ad");
  }, []);

  const startContent = useCallback((resumeAt = 0) => {
    contentResumeAt.current = resumeAt;
    setActiveSlot(null);
    setHookEnded(false);
    setPhase("content");
    fired.current.clear();
  }, []);

  useEffect(() => {
    let cancelled = false;
    // Reset all playback state whenever target video changes
    fired.current.clear();
    playedSlotIds.current.clear();
    contentResumeAt.current = 0;
    lastSeekKeyRef.current = null;
    setError(null);
    setActiveSlot(null);
    setHookEnded(false);

    if (initialManifest) {
      setManifest(initialManifest);
      const preroll = initialManifest.adSlots?.find((s) => s.slotType === "preroll");
      if (preroll) startAd(preroll);
      else startContent(0);
      return;
    }

    // Fast path for direct uploaded/streamed videos: skip Panorama playback API when panoramaVideoId is unset
    if (!panoramaVideoId) {
      const fb = buildFallbackManifest({ fallbackBlobUrl, title, reviewMode, hookSeconds: hookLimit });
      if (fb) {
        setManifest(fb);
        startContent(0);
      } else {
        setError("Video playback is currently unavailable.");
        setPhase("error");
      }
      return undefined;
    }

    setPhase("loading");
    setManifest(null);

    void (async () => {
      let data = await fetchVideoPlayback(panoramaVideoId);
      if (!data && rmvVideoId) {
        data = await fetchVideoPlaybackByRmvId(rmvVideoId);
      }
      if (cancelled) return;

      if (!data) {
        const fb = buildFallbackManifest({ fallbackBlobUrl, title, reviewMode, hookSeconds: hookLimit });
        if (fb) {
          setManifest(fb);
          startContent(0);
          return;
        }
        setError("Video playback is currently unavailable.");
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
  }, [
    panoramaVideoId,
    rmvVideoId,
    fallbackBlobUrl,
    title,
    reviewMode,
    hookLimit,
    initialManifest,
    startAd,
    startContent,
  ]);

  const emitMilestone = useCallback(
    async (slot, milestone, ctx) => {
      if (!manifest || manifest.isDirectFallback) return;
      const key = `${slot.slotId}:${milestone}`;
      if (fired.current.has(key)) return;
      // Add synchronously BEFORE awaiting to prevent duplicate fires on rapid timeupdate events
      fired.current.add(key);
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
      if (!result.ok) {
        fired.current.delete(key);
      }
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

  const onAdTime = useCallback(() => {
    const v = videoRef.current;
    if (!v || !activeSlot || phase !== "ad" || v.paused) return;
    const now = Date.now();
    if (lastAdTickRef.current > 0) {
      const delta = Math.min(1, (now - lastAdTickRef.current) / 1000);
      adElapsedRef.current += delta;
    }
    lastAdTickRef.current = now;
    const elapsed = adElapsedRef.current;
    setAdElapsedSec(elapsed);

    if (adPolicy.maxAdDurationSec > 0 && elapsed >= adPolicy.maxAdDurationSec) {
      finishAd();
      return;
    }
    if (!v.duration || !Number.isFinite(v.duration)) return;
    const p = v.currentTime / v.duration;
    for (const { m, at } of MILESTONES) {
      if (p >= at) {
        void emitMilestone(activeSlot, m, { currentTime: v.currentTime, duration: v.duration });
      }
    }
  }, [activeSlot, phase, adPolicy.maxAdDurationSec, emitMilestone, finishAd]);

  const onContentTime = useCallback(() => {
    const v = videoRef.current;
    if (!v || phase !== "content" || !manifest) return;
    if (typeof onTimeChange === "function") {
      onTimeChange(Math.floor(v.currentTime || 0));
    }

    // Enforce hook-only review window
    if (isHookMode && v.currentTime >= hookLimit) {
      v.pause();
      v.currentTime = hookLimit;
      setHookEnded(true);
      setPhase("done");
      return;
    }

    if (!v.duration || !Number.isFinite(v.duration)) return;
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
  }, [phase, manifest, onTimeChange, isHookMode, hookLimit, slotsByType.midroll, adPolicy.defaultMidrollAtPercent, startAd]);

  const parsedSeek = useMemo(() => parseSeekRequest(seekToSeconds), [seekToSeconds]);

  useEffect(() => {
    if (!parsedSeek || phase === "ad" || phase === "loading" || phase === "error") return;
    if (lastSeekKeyRef.current === parsedSeek.key) return;
    const v = videoRef.current;
    if (!v) return;
    lastSeekKeyRef.current = parsedSeek.key;
    const sec = Math.max(0, parsedSeek.seconds);
    if (phase === "done") {
      setHookEnded(false);
      setPhase("content");
    }
    v.currentTime = isHookMode ? Math.min(sec, hookLimit) : sec;
    void v.play().catch(() => undefined);
  }, [parsedSeek, phase, isHookMode, hookLimit]);

  const onVideoEnded = useCallback(() => {
    if (phase === "ad") {
      finishAd();
      return;
    }
    if (phase === "content") {
      const postroll = slotsByType.postroll.find((s) => !playedSlotIds.current.has(s.slotId));
      if (postroll && !isHookMode) startAd(postroll);
      else setPhase("done");
    }
  }, [phase, finishAd, slotsByType.postroll, startAd, isHookMode]);

  const onVideoError = useCallback(() => {
    // If an ad fails to load/play, immediately skip to creator content so playback never deadlocks
    if (phase === "ad") {
      finishAd();
      return;
    }
    // If Panorama content source fails and we have a Blob fallback, switch seamlessly
    if (manifest && !manifest.isDirectFallback && isSafeHttp(fallbackBlobUrl)) {
      const fb = buildFallbackManifest({ fallbackBlobUrl, title, reviewMode, hookSeconds: hookLimit });
      if (fb) {
        setManifest(fb);
        setPhase("content");
        return;
      }
    }
    setError("Could not load this video file.");
    setPhase("error");
  }, [phase, finishAd, manifest, fallbackBlobUrl, title, reviewMode, hookLimit]);

  const handleLoadedMetadata = useCallback(() => {
    const v = videoRef.current;
    if (!v || phase !== "content") return;
    if (contentResumeAt.current > 0) {
      v.currentTime = contentResumeAt.current;
      contentResumeAt.current = 0;
    }
  }, [phase]);

  const replayContent = useCallback(() => {
    setHookEnded(false);
    setPhase("content");
    const v = videoRef.current;
    if (v) {
      v.currentTime = 0;
      void v.play().catch(() => undefined);
    }
  }, []);

  const isAd = phase === "ad" && Boolean(activeSlot);
  const resolvedSources = useMemo(() => {
    if (!manifest) return [];
    const rawSources =
      isAd && activeSlot?.creative?.sources?.length ? activeSlot.creative.sources : manifest.sources || [];
    return rawSources
      .map((s) => {
        const rawSrc = typeof s?.src === "string" ? s.src.trim() : "";
        if (!rawSrc || rawSrc.startsWith("//") || rawSrc.startsWith("\\\\")) {
          return { ...s, src: "" };
        }
        const skipPanoramaResolve = (!isAd && Boolean(manifest.isDirectFallback)) || rawSrc.startsWith("/api/");
        const resolved = skipPanoramaResolve
          ? isSafeHttp(rawSrc)
            ? rawSrc
            : ""
          : resolvePanoramaAssetUrl(rawSrc);
        const type = isHlsSource(resolved) ? "application/vnd.apple.mpegurl" : s.type || "video/mp4";
        return { ...s, src: resolved, type };
      })
      .filter((s) => Boolean(s.src));
  }, [manifest, isAd, activeSlot]);

  const primarySrc = resolvedSources[0]?.src || "";
  const isPrimaryHls = Boolean(primarySrc && isHlsSource(primarySrc));

  // Autoplay pre-roll/mid-roll/post-roll ads with wall-clock fallback so ads never deadlock playback
  useEffect(() => {
    if (phase !== "ad" || !activeSlot) return undefined;
    if (resolvedSources.length === 0) {
      finishAd();
      return undefined;
    }
    const v = videoRef.current;
    if (v) {
      const playPromise = v.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => finishAd());
      }
    }
    const startupTimer = setTimeout(() => {
      if (adElapsedRef.current < 0.25) {
        finishAd();
      }
    }, 6_000);
    const maxMs = Math.max(10, Math.min(Number(adPolicy.maxAdDurationSec) || 120, 120)) * 1_000;
    const hardCapTimer = setTimeout(() => {
      finishAd();
    }, maxMs + 2_000);
    return () => {
      clearTimeout(startupTimer);
      clearTimeout(hardCapTimer);
    };
  }, [phase, activeSlot, finishAd, adPolicy.maxAdDurationSec, resolvedSources.length]);

  // Dynamically load hls.js for .m3u8 streams on browsers without native HLS (Chrome/Firefox/Edge)
  useEffect(() => {
    if (phase === "loading" || phase === "error" || !primarySrc || !isPrimaryHls) return undefined;
    const video = videoRef.current;
    if (!video) return undefined;
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      if (video.src !== primarySrc) {
        video.src = primarySrc;
      }
      return undefined;
    }
    let hls = null;
    let cancelled = false;
    void import("hls.js")
      .then(({ default: Hls }) => {
        if (cancelled || !videoRef.current) return;
        if (!Hls || !Hls.isSupported()) return;
        hls = new Hls({ enableWorker: true });
        hls.loadSource(primarySrc);
        hls.attachMedia(videoRef.current);
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          if (data?.fatal) {
            hls?.destroy();
            hls = null;
            onVideoError();
          }
        });
      })
      .catch(() => {
        if (!cancelled) onVideoError();
      });
    return () => {
      cancelled = true;
      if (hls) {
        hls.destroy();
        hls = null;
      }
    };
  }, [phase, primarySrc, isPrimaryHls, onVideoError]);

  if (phase === "loading") {
    return (
      <div className="muted" style={{ padding: compact ? "0.5rem 0" : "0.75rem 0" }}>
        Loading video…
      </div>
    );
  }

  if (phase === "error" || !manifest) {
    return (
      <div className="msg error" role="alert" style={{ marginTop: "0.5rem" }}>
        {error || "Playback unavailable"}
      </div>
    );
  }

  const canSkip = isAd && adElapsedSec >= adPolicy.skipAfterSec;
  const skipRemaining = Math.max(0, Math.ceil(adPolicy.skipAfterSec - adElapsedSec));

  return (
    <div
      style={{
        margin: compact ? "0.5rem 0" : "0.75rem 0 1rem",
        maxWidth: compact ? 480 : 680,
        border: "1px solid rgba(102, 148, 174, 0.35)",
        borderRadius: 12,
        overflow: "hidden",
        background: "#111820",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          padding: "0.4rem 0.7rem",
          fontSize: "0.78rem",
          color: "#dbe8f2",
          background: "#1c2a36",
        }}
      >
        <span>
          {isAd
            ? `Ad · ${activeSlot.creative?.title || activeSlot.slotType}`
            : manifest.title || title || "Video"}
          {!isAd && isHookMode ? ` · Hook clip (0:00–0:${String(hookLimit).padStart(2, "0")})` : ""}
        </span>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {isAd ? (
            canSkip ? (
              <button type="button" className="btn btn-sm btn-secondary" onClick={finishAd}>
                Skip ad
              </button>
            ) : (
              <span style={{ opacity: 0.8 }}>Skip in {skipRemaining}s</span>
            )
          ) : null}
          {phase === "done" ? (
            <button type="button" className="btn btn-sm btn-primary" onClick={replayContent}>
              {hookEnded ? "Replay hook" : "Replay"}
            </button>
          ) : null}
        </div>
      </div>

      <video
        key={`${isAd ? `ad-${activeSlot?.slotId}` : `content-${manifest.videoId}`}-${primarySrc || "none"}`}
        ref={videoRef}
        style={{ width: "100%", display: "block", background: "#000", maxHeight: compact ? 300 : 420 }}
        controls={!isAd}
        preload="metadata"
        muted={isAd}
        playsInline
        onLoadedMetadata={handleLoadedMetadata}
        onCanPlay={() => {
          if (phase === "ad" && videoRef.current?.paused) {
            const p = videoRef.current.play();
            if (p && typeof p.catch === "function") p.catch(() => finishAd());
          }
        }}
        onPause={() => {
          lastAdTickRef.current = 0;
        }}
        onTimeUpdate={() => {
          if (phase === "ad") onAdTime();
          if (phase === "content") onContentTime();
        }}
        onEnded={onVideoEnded}
        onError={onVideoError}
      >
        {!isPrimaryHls
          ? resolvedSources.map((s) => (
              <source key={s.src} src={s.src} type={s.type || "video/mp4"} />
            ))
          : null}
      </video>
    </div>
  );
}
