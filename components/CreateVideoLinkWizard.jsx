"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { put } from "@vercel/blob/client";
import { EVM_CHAIN_CONFIG, SOLANA_NETWORK_CONFIG } from "@/lib/revenue/splitter";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";
import {
  PLATFORM_FEE_BPS,
  PLATFORM_FEE_PERCENT,
  computeBountyFeeSplit,
} from "@/lib/rmv/bountyScoring";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { pickPanoramaPlaybackId } from "@/lib/panoramaMarket";
import { canonicalYouTubeWatchUrl, extractYouTubeVideoId } from "@/lib/videoSource";

const USDC_PRESETS = [10, 25, 50, 100];
const TOP_PCT_PRESETS = [10, 20, 25, 50];
const TOP_COUNT_PRESETS = [10, 20, 40, 100];
const DEFAULT_SOLANA_NETWORK = ["mainnet", "mainnet-beta"].includes(
  String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").trim().toLowerCase(),
)
  ? "mainnet-beta"
  : "devnet";

function titleFromFilename(filename) {
  return String(filename || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
}

function formatFileSizeMb(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return "";
  return mb < 1 ? `${Math.round(mb * 1024)} KB` : `${mb.toFixed(1)} MB`;
}

/**
 * Guided 3-step creator onboarding flow:
 * 1. Drag/drop upload video (or pick an uploaded video)
 * 2. Set ETH or Solana USDC bounty terms for commenters (3.5% platform fee)
 * 3. Publish & share link (with embedded Comment Protocol comments + optional instant funding)
 */
export function CreateVideoLinkWizard({ videos = [], onPublished, flash }) {
  const fileInputRef = useRef(null);

  const [step, setStep] = useState(1);

  // Step 1: Video upload / selection
  const [sourceMode, setSourceMode] = useState("file"); // "file" | "youtube"
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [reviewMode, setReviewMode] = useState("full");
  const [hookSeconds, setHookSeconds] = useState(10);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [selectedVideo, setSelectedVideo] = useState(null);

  // Step 2: USDC bounty terms for commenters (3.5% platform fee)
  const [enableBounty, setEnableBounty] = useState(true);
  const [chainFamily, setChainFamily] = useState("solana"); // "solana" | "evm"
  const [solanaNetwork, setSolanaNetwork] = useState(DEFAULT_SOLANA_NETWORK);
  const [evmChainId, setEvmChainId] = useState(8453);
  const [bountyDollars, setBountyDollars] = useState(25);
  const [payoutRuleType, setPayoutRuleType] = useState("count"); // "percent" | "count"
  const [splitMode, setSplitMode] = useState("equal"); // "equal" | "weighted"
  const [topPct, setTopPct] = useState(20);
  const [topCount, setTopCount] = useState(10);
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [termsNote, setTermsNote] = useState("");
  const [publishing, setPublishing] = useState(false);

  // Step 3: Published share card
  const [published, setPublished] = useState(null);
  const [copiedKey, setCopiedKey] = useState("");
  const [bountyRefreshKey, setBountyRefreshKey] = useState(0);

  const grossCents = Math.max(0, Math.round(Number(bountyDollars || 0) * 100));
  const feeSplit = computeBountyFeeSplit(grossCents, PLATFORM_FEE_BPS);
  const effectiveTopPct =
    payoutRuleType === "count"
      ? Math.min(100, Math.max(1, Math.round((Number(topCount || 1) / Math.max(1, Number(reviewerTarget || 10))) * 100)))
      : Math.min(100, Math.max(1, Number(topPct) || 20));

  function acceptDroppedFile(dropped) {
    if (!dropped) return;
    setFile(dropped);
    if (!title.trim()) {
      setTitle(titleFromFilename(dropped.name));
    }
  }

  async function copyUrl(key, url) {
    if (!url || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      flash?.("ok", "Share link copied to clipboard.");
      window.setTimeout(() => setCopiedKey((c) => (c === key ? "" : c)), 1800);
    } catch {
      flash?.("error", "Could not copy link.");
    }
  }

  async function handleStep1Upload(e) {
    e.preventDefault();
    if (!title.trim()) {
      flash?.("error", "Enter a title for your video.");
      return;
    }

    if (sourceMode === "youtube") {
      const ytId = extractYouTubeVideoId(youtubeUrl);
      if (!ytId) {
        flash?.("error", "Paste a valid YouTube link (youtube.com/watch, youtu.be, or Shorts).");
        return;
      }
      setUploading(true);
      flash?.("", "");
      try {
        const vRes = await fetch("/api/videos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            youtubeUrl: canonicalYouTubeWatchUrl(ytId),
            title: title.trim(),
            description: description.trim(),
          }),
        });
        const vJson = await vRes.json().catch(() => ({}));
        if (!vRes.ok || !vJson.video) {
          throw new Error(vJson.error || "Failed to link YouTube video");
        }
        setSelectedVideo(vJson.video);
        setYoutubeUrl("");
        onPublished?.();
        flash?.("ok", "YouTube video linked! Now set your USDC bounty terms.");
        setStep(2);
      } catch (err) {
        flash?.("error", err?.message || "Could not link YouTube video");
      } finally {
        setUploading(false);
      }
      return;
    }

    if (!file) {
      flash?.("error", "Drop or choose a video file (.mp4, .webm, .mov, or .mkv).");
      return;
    }

    setUploading(true);
    flash?.("", "");
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ filename: file.name, sizeBytes: file.size }),
      });
      const signJson = await signRes.json().catch(() => ({}));
      if (!signRes.ok) {
        throw new Error(signJson.error || "Could not prepare upload");
      }

      if (signJson.provider !== "vercel-blob" || !signJson.clientToken) {
        throw new Error(signJson.note || "Video storage is not configured in this environment.");
      }

      setUploadPct(1);
      const uploaded = await put(signJson.storageKey, file, {
        access: "public",
        token: signJson.clientToken,
        onUploadProgress: (evt) => {
          if (evt?.percentage != null) {
            setUploadPct(Math.min(100, Math.round(evt.percentage)));
          }
        },
      });
      setUploadPct(100);

      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          storageKey: signJson.storageKey,
          blobUrl: uploaded.url,
          title: title.trim(),
          description: description.trim(),
          filename: file.name,
          mimeType: file.type || "video/mp4",
        }),
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok || !vJson.video) {
        throw new Error(vJson.error || "Failed to save video metadata");
      }

      setSelectedVideo(vJson.video);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      onPublished?.();
      flash?.("ok", "Video uploaded! Now set your USDC bounty terms.");
      setStep(2);
    } catch (err) {
      flash?.("error", err?.message || "Upload failed");
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  }

  function handleSelectExisting(videoId) {
    const found = videos.find((v) => v.id === videoId);
    if (!found) return;
    setSelectedVideo(found);
    setTitle(found.title || "");
    setDescription(found.description || "");
    setStep(2);
  }

  async function handlePublishLink(e) {
    e.preventDefault();
    if (!selectedVideo?.id) {
      flash?.("error", "Upload or select a video first.");
      setStep(1);
      return;
    }

    if (enableBounty && (!Number.isFinite(grossCents) || grossCents < 100)) {
      flash?.("error", "Minimum USDC bounty pool is $1.00.");
      return;
    }

    setPublishing(true);
    flash?.("", "");
    try {
      // 1. Make video public so /videos/[id] is immediately shareable
      const pubRes = await fetch(`/api/videos/${encodeURIComponent(selectedVideo.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isPublic: true }),
      });
      if (!pubRes.ok) {
        const j = await pubRes.json().catch(() => ({}));
        throw new Error(j.error || "Could not publish video link");
      }

      // 2. Create review request linked to the video
      const rulePrefix =
        payoutRuleType === "count" ? `Top ${topCount} commenters` : `Top ${effectiveTopPct}% of commenters`;
      const combinedTerms = termsNote.trim()
        ? `${rulePrefix} · ${termsNote.trim()}`
        : payoutRuleType === "count"
          ? rulePrefix
          : "";

      const reqRes = await fetch("/api/review-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          videoId: selectedVideo.id,
          goals: description.trim() || combinedTerms,
          reviewerTarget: Math.max(1, Math.min(500, Number(reviewerTarget) || 10)),
          templateSlug: "general",
          reviewMode,
          hookSeconds: Number(hookSeconds) || 10,
        }),
      });
      const reqJson = await reqRes.json().catch(() => ({}));
      if (!reqRes.ok || !reqJson.request?.id) {
        throw new Error(reqJson.error || "Could not create review link");
      }

      const requestId = reqJson.request.id;
      let bountyResult = null;

      // 3. Attach dual-chain ETH / SOL USDC bounty terms (3.5% platform fee)
      if (enableBounty) {
        const tokenAddress =
          chainFamily === "evm"
            ? EVM_CHAIN_CONFIG[Number(evmChainId)]?.usdcAddress || ""
            : SOLANA_NETWORK_CONFIG[solanaNetwork]?.usdcMint || "";

        const btyRes = await fetch(
          `/api/review-requests/${encodeURIComponent(requestId)}/bounty`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              amountCents: grossCents,
              minTopPercentile: effectiveTopPct,
              asset: "USDC",
              chainFamily,
              network: chainFamily === "solana" ? solanaNetwork : undefined,
              chainId: chainFamily === "evm" ? Number(evmChainId) : undefined,
              tokenAddress,
              termsNote: combinedTerms.slice(0, 400),
              splitMode,
            }),
          },
        );
        const btyJson = await btyRes.json().catch(() => ({}));
        if (!btyRes.ok) {
          throw new Error(btyJson.error || "Could not save USDC bounty terms");
        }
        bountyResult = btyJson;
      }

      const videoShareUrl = videoThreadTarget(selectedVideo.id).id;
      const reviewShareUrl = reviewRequestThreadTarget(requestId).id;

      setPublished({
        video: { ...selectedVideo, is_public: true, isPublic: true },
        requestId,
        bounty: bountyResult,
        videoShareUrl,
        reviewShareUrl,
      });
      setBountyRefreshKey((k) => k + 1);
      onPublished?.();
      flash?.("ok", "Video link published with Comment Protocol comments ready to share!");
      setStep(3);
    } catch (err) {
      flash?.("error", err?.message || "Failed to publish video link.");
    } finally {
      setPublishing(false);
    }
  }

  function resetWizard() {
    setStep(1);
    setTitle("");
    setDescription("");
    setFile(null);
    setSelectedVideo(null);
    setPublished(null);
    setTermsNote("");
  }

  const railSummary =
    chainFamily === "evm"
      ? `${EVM_CHAIN_CONFIG[Number(evmChainId)]?.name || "EVM"} ERC20 USDC`
      : `Solana SPL USDC (${solanaNetwork === "mainnet-beta" ? "Mainnet" : "Devnet"})`;

  return (
    <section className="panel" style={{ marginBottom: 0 }}>
      <div className="item-card__head" style={{ marginBottom: "0.75rem" }}>
        <div>
          <h2 style={{ marginBottom: "0.2rem" }}>Add New Video &amp; Publish Link</h2>
          <p className="muted" style={{ margin: 0 }}>
            Upload your video, set ETH or Solana USDC bounty terms for commenters (
            {PLATFORM_FEE_PERCENT}% platform fee), and get a shareable link with Comment Protocol
            comments embedded.
          </p>
        </div>
      </div>

      {/* 3-Step Progress Bar */}
      <div
        role="list"
        aria-label="Publish steps"
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
          gap: "0.5rem",
          marginBottom: "1rem",
        }}
      >
        {[
          { n: 1, label: "1. Upload video" },
          { n: 2, label: "2. Set USDC bounty terms" },
          { n: 3, label: "3. Publish & share link" },
        ].map((s) => {
          const isActive = step === s.n;
          const isDone = step > s.n;
          const clickable =
            s.n === 1 || (s.n === 2 && Boolean(selectedVideo)) || (s.n === 3 && Boolean(published));
          return (
            <button
              key={s.n}
              type="button"
              role="listitem"
              disabled={!clickable}
              onClick={() => {
                if (s.n === 1) setStep(1);
                if (s.n === 2 && selectedVideo) setStep(2);
                if (s.n === 3 && published) setStep(3);
              }}
              style={{
                textAlign: "left",
                padding: "0.55rem 0.75rem",
                borderRadius: 10,
                border: isActive
                  ? "2px solid #1b6d96"
                  : isDone
                    ? "1px solid rgba(25, 135, 84, 0.45)"
                    : "1px solid rgba(112, 155, 180, 0.3)",
                background: isActive
                  ? "rgba(27, 109, 150, 0.1)"
                  : isDone
                    ? "rgba(25, 135, 84, 0.08)"
                    : "rgba(255, 255, 255, 0.65)",
                fontWeight: isActive || isDone ? 700 : 500,
                fontSize: "0.86rem",
                cursor: clickable ? "pointer" : "default",
                opacity: clickable ? 1 : 0.6,
              }}
            >
              {isDone ? "✓ " : ""}
              {s.label}
            </button>
          );
        })}
      </div>

      {/* STEP 1: DRAG & DROP VIDEO UPLOAD OR YOUTUBE LINK */}
      {step === 1 ? (
        <div>
          <form onSubmit={handleStep1Upload}>
            <div className="cta-row" style={{ marginBottom: "0.75rem" }}>
              <button
                type="button"
                className={sourceMode === "file" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                onClick={() => setSourceMode("file")}
              >
                Upload Video File
              </button>
              <button
                type="button"
                className={sourceMode === "youtube" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                onClick={() => setSourceMode("youtube")}
              >
                YouTube Link
              </button>
            </div>

            {sourceMode === "youtube" ? (
              <div className="field">
                <label htmlFor="wiz-yt-url">YouTube video or Shorts URL</label>
                <input
                  id="wiz-yt-url"
                  type="url"
                  placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                  value={youtubeUrl}
                  onChange={(e) => setYoutubeUrl(e.target.value)}
                />
                {youtubeUrl.trim() && !extractYouTubeVideoId(youtubeUrl) ? (
                  <p className="muted" style={{ color: "#a11938", margin: "0.35rem 0 0", fontSize: "0.82rem" }}>
                    Enter a valid youtube.com/watch, youtu.be, or youtube.com/shorts link.
                  </p>
                ) : null}
              </div>
            ) : (
              <div className="field">
                <label htmlFor="wiz-file">Drop your video here</label>
                <div
                  className={dragging ? "video-dropzone video-dropzone--active" : "video-dropzone"}
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const dropped = e.dataTransfer?.files?.[0];
                    if (dropped) acceptDroppedFile(dropped);
                  }}
                >
                  <input
                    ref={fileInputRef}
                    id="wiz-file"
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,.mkv"
                    style={{ display: "none" }}
                    onChange={(e) => acceptDroppedFile(e.target.files?.[0] || null)}
                  />
                  {file ? (
                    <>
                      <strong style={{ fontSize: "0.96rem", color: "#12587c" }}>
                        ✓ {file.name} ({formatFileSizeMb(file.size)})
                      </strong>
                      <span className="muted" style={{ fontSize: "0.82rem" }}>
                        Click or drag another file to replace
                      </span>
                    </>
                  ) : (
                    <>
                      <strong style={{ fontSize: "1rem", color: "#12587c" }}>
                        Drag &amp; drop your video file here, or click to browse
                      </strong>
                      <span className="muted" style={{ fontSize: "0.83rem" }}>
                        Supports .mp4, .webm, .mov, .mkv — up to 500 MB
                      </span>
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="grid-2">
              <div className="field">
                <label htmlFor="wiz-title">Video title</label>
                <input
                  id="wiz-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Launch Trailer Cut A — 30s"
                  required
                />
              </div>
              <div className="field">
                <label>Playback mode</label>
                <div className="radio-row">
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="wizMode"
                      checked={reviewMode === "full"}
                      onChange={() => setReviewMode("full")}
                    />
                    Full video
                  </label>
                  <label className="radio-option">
                    <input
                      type="radio"
                      name="wizMode"
                      checked={reviewMode === "hook"}
                      onChange={() => setReviewMode("hook")}
                    />
                    Hook only ({hookSeconds}s)
                  </label>
                </div>
              </div>
            </div>

            {reviewMode === "hook" ? (
              <div className="field" style={{ maxWidth: 240 }}>
                <label htmlFor="wiz-hook">Hook length (seconds)</label>
                <input
                  id="wiz-hook"
                  type="number"
                  min={3}
                  max={120}
                  value={hookSeconds}
                  onChange={(e) => setHookSeconds(Number(e.target.value))}
                />
              </div>
            ) : null}

            <div className="field">
              <label htmlFor="wiz-prompt">Prompt for commenters (optional)</label>
              <textarea
                id="wiz-prompt"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Does the first 5 seconds hook you? Where does pacing drag?"
              />
            </div>

            <div className="cta-row">
              <button type="submit" className="btn btn-cta-xl" disabled={uploading}>
                {uploading
                  ? uploadPct > 0
                    ? `Uploading video (${uploadPct}%)…`
                    : "Uploading video…"
                  : "Upload & continue to USDC terms →"}
              </button>
            </div>

            {uploading && uploadPct > 0 ? (
              <div
                role="progressbar"
                aria-valuenow={uploadPct}
                aria-valuemin={0}
                aria-valuemax={100}
                style={{
                  marginTop: "0.6rem",
                  height: 8,
                  borderRadius: 999,
                  background: "rgba(112, 155, 180, 0.25)",
                  overflow: "hidden",
                  maxWidth: 380,
                }}
              >
                <div
                  style={{
                    width: `${uploadPct}%`,
                    height: "100%",
                    background: "#12587c",
                    transition: "width 0.15s ease",
                  }}
                />
              </div>
            ) : null}
          </form>

          {videos.length > 0 ? (
            <div
              style={{
                marginTop: "1rem",
                paddingTop: "0.85rem",
                borderTop: "1px dashed rgba(112, 155, 180, 0.35)",
              }}
            >
              <div className="field" style={{ maxWidth: 420, marginBottom: 0 }}>
                <label htmlFor="wiz-existing">Or use an already-uploaded video</label>
                <select
                  id="wiz-existing"
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) handleSelectExisting(e.target.value);
                  }}
                >
                  <option value="">Choose from your uploaded videos…</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* STEP 2: SET USDC BOUNTY TERMS FOR COMMENTERS */}
      {step === 2 && selectedVideo ? (
        <form onSubmit={handlePublishLink}>
          <div className="summary-box" style={{ marginBottom: "0.9rem" }}>
            <strong>Selected video:</strong> {selectedVideo.title}{" "}
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              style={{ marginLeft: 8 }}
              onClick={() => setStep(1)}
            >
              Change video
            </button>
          </div>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              fontWeight: 600,
              marginBottom: "0.85rem",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={enableBounty}
              onChange={(e) => setEnableBounty(e.target.checked)}
            />
            Reward top commenters with a USDC bounty pool ({PLATFORM_FEE_PERCENT}% platform fee)
          </label>

          {enableBounty ? (
            <>
              <div className="field">
                <label>USDC settlement rail (supports both ETH &amp; Solana USDC)</label>
                <div className="cta-row">
                  <button
                    type="button"
                    className={chainFamily === "solana" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                    onClick={() => setChainFamily("solana")}
                  >
                    Solana SPL USDC
                  </button>
                  <button
                    type="button"
                    className={chainFamily === "evm" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                    onClick={() => setChainFamily("evm")}
                  >
                    Ethereum / Base ERC20 USDC
                  </button>
                </div>
              </div>

              <div className="grid-2">
                {chainFamily === "solana" ? (
                  <div className="field">
                    <label htmlFor="wiz-sol-net">Solana cluster</label>
                    <select
                      id="wiz-sol-net"
                      value={solanaNetwork}
                      onChange={(e) => setSolanaNetwork(e.target.value)}
                    >
                      <option value="devnet">Solana Devnet (SPL USDC)</option>
                      <option value="mainnet-beta">Solana Mainnet-Beta (SPL USDC)</option>
                    </select>
                  </div>
                ) : (
                  <div className="field">
                    <label htmlFor="wiz-evm-chain">Ethereum / Base network</label>
                    <select
                      id="wiz-evm-chain"
                      value={evmChainId}
                      onChange={(e) => setEvmChainId(Number(e.target.value))}
                    >
                      <option value={1}>Ethereum Mainnet (ERC20 USDC)</option>
                      <option value={8453}>Base Mainnet (ERC20 USDC)</option>
                      <option value={11155111}>Ethereum Sepolia (Testnet USDC)</option>
                      <option value={84532}>Base Sepolia (Testnet USDC)</option>
                    </select>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="wiz-usdc">Total bounty pool (USDC)</label>
                  <div className="cta-row" style={{ marginBottom: "0.4rem" }}>
                    {USDC_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        className={
                          Number(bountyDollars) === amt
                            ? "btn btn-sm btn-primary"
                            : "btn btn-sm btn-secondary"
                        }
                        onClick={() => setBountyDollars(amt)}
                      >
                        ${amt}
                      </button>
                    ))}
                  </div>
                  <input
                    id="wiz-usdc"
                    type="number"
                    min={1}
                    step={1}
                    value={bountyDollars}
                    onChange={(e) => setBountyDollars(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Payout split rule</label>
                  <div className="cta-row" style={{ marginBottom: "0.45rem" }}>
                    <button
                      type="button"
                      className={
                        payoutRuleType === "percent" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"
                      }
                      onClick={() => setPayoutRuleType("percent")}
                    >
                      Top % of commenters
                    </button>
                    <button
                      type="button"
                      className={
                        payoutRuleType === "count" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"
                      }
                      onClick={() => setPayoutRuleType("count")}
                    >
                      Top N commenters
                    </button>
                  </div>

                  {payoutRuleType === "percent" ? (
                    <>
                      <div className="cta-row" style={{ marginBottom: "0.4rem" }}>
                        {TOP_PCT_PRESETS.map((pct) => (
                          <button
                            key={pct}
                            type="button"
                            className={
                              Number(topPct) === pct
                                ? "btn btn-sm btn-primary"
                                : "btn btn-sm btn-secondary"
                            }
                            onClick={() => setTopPct(pct)}
                          >
                            Top {pct}%
                          </button>
                        ))}
                      </div>
                      <input
                        id="wiz-pct"
                        aria-label="Top percent of commenters"
                        type="number"
                        min={1}
                        max={100}
                        value={topPct}
                        onChange={(e) => setTopPct(Number(e.target.value))}
                      />
                    </>
                  ) : (
                    <>
                      <div className="cta-row" style={{ marginBottom: "0.4rem" }}>
                        {TOP_COUNT_PRESETS.map((n) => (
                          <button
                            key={n}
                            type="button"
                            className={
                              Number(topCount) === n
                                ? "btn btn-sm btn-primary"
                                : "btn btn-sm btn-secondary"
                            }
                            onClick={() => setTopCount(n)}
                          >
                            Top {n}
                          </button>
                        ))}
                      </div>
                      <input
                        id="wiz-count"
                        aria-label="Top number of commenters"
                        type="number"
                        min={1}
                        max={500}
                        value={topCount}
                        onChange={(e) => setTopCount(Number(e.target.value))}
                      />
                    </>
                  )}
                </div>

                <div className="field">
                  <label>Payout distribution</label>
                  <div className="cta-row" style={{ marginBottom: "0.45rem" }}>
                    <button
                      type="button"
                      className={splitMode === "equal" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                      onClick={() => setSplitMode("equal")}
                    >
                      Equal split
                    </button>
                    <button
                      type="button"
                      className={splitMode === "weighted" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                      onClick={() => setSplitMode("weighted")}
                    >
                      Weighted by rank (3× → 1/3×)
                    </button>
                  </div>
                  <p className="muted" style={{ margin: "0 0 0.65rem", fontSize: "0.8rem" }}>
                    {splitMode === "weighted"
                      ? "Top-ranked comment earns 3× the average payout; the last ranked in the top pool earns 1/3 avg."
                      : "Every winning commenter in the top pool receives an equal share."}
                  </p>
                  <label htmlFor="wiz-target">Target commenter count</label>
                  <input
                    id="wiz-target"
                    type="number"
                    min={1}
                    max={500}
                    value={reviewerTarget}
                    onChange={(e) => setReviewerTarget(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="wiz-terms">Commenter payout terms / criteria (optional)</label>
                <input
                  id="wiz-terms"
                  value={termsNote}
                  onChange={(e) => setTermsNote(e.target.value)}
                  placeholder="e.g. Specific timestamped notes on hook, pacing, and CTA clarity"
                  maxLength={400}
                />
              </div>

              {/* Transparent 3.5% Platform Fee Breakdown */}
              <div className="fee-breakdown" aria-label="Bounty fee breakdown">
                <div className="fee-breakdown__item">
                  <span className="fee-breakdown__label">Total Bounty Escrow</span>
                  <span className="fee-breakdown__value">
                    ${(feeSplit.grossCents / 100).toFixed(2)} USDC
                  </span>
                </div>
                <div className="fee-breakdown__item">
                  <span className="fee-breakdown__label">
                    Platform Fee ({PLATFORM_FEE_PERCENT}%)
                  </span>
                  <span className="fee-breakdown__value">
                    -${(feeSplit.feeCents / 100).toFixed(2)} USDC
                  </span>
                </div>
                <div className="fee-breakdown__item">
                  <span className="fee-breakdown__label">Commenter Payout Pool (96.5%)</span>
                  <span className="fee-breakdown__value" style={{ color: "#126b4a" }}>
                    ${(feeSplit.netPoolCents / 100).toFixed(2)} USDC
                  </span>
                </div>
              </div>

              <div className="summary-box" style={{ marginBottom: "0.9rem" }}>
                <strong>Summary:</strong> Public share link on <strong>{railSummary}</strong> —{" "}
                <strong>${(feeSplit.netPoolCents / 100).toFixed(2)} USDC</strong> net pool distributed
                to{" "}
                <strong>
                  {payoutRuleType === "count"
                    ? `the top ${topCount} commenters`
                    : `the top ${effectiveTopPct}% of commenters`}
                </strong>{" "}
                (after {PLATFORM_FEE_PERCENT}% platform fee on ${(feeSplit.grossCents / 100).toFixed(2)}{" "}
                USDC total).
              </div>
            </>
          ) : (
            <p className="muted">
              Publishing without a bounty — anyone with your link can watch and post Comment
              Protocol comments for free.
            </p>
          )}

          <div className="cta-row">
            <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
              ← Back
            </button>
            <button type="submit" className="btn btn-cta-xl" disabled={publishing}>
              {publishing ? "Publishing link…" : "Publish video link →"}
            </button>
          </div>
        </form>
      ) : null}

      {/* STEP 3: PUBLISHED & READY TO SHARE */}
      {step === 3 && published ? (
        <div style={{ display: "grid", gap: "1rem" }}>
          <div className="msg ok">
            <strong>Your video link is live and ready to share!</strong> Comment Protocol comments
            are already embedded below your video.
          </div>

          <div className="summary-box">
            <div className="field" style={{ marginBottom: "0.6rem" }}>
              <label htmlFor="wiz-share-url">Shareable video link</label>
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                <input
                  id="wiz-share-url"
                  readOnly
                  value={published.videoShareUrl}
                  onFocus={(e) => e.target.select()}
                  style={{ flex: "1 1 260px" }}
                />
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => copyUrl("video", published.videoShareUrl)}
                >
                  {copiedKey === "video" ? "Copied ✓" : "Copy video link"}
                </button>
                <Link
                  href={`/videos/${encodeURIComponent(published.video.id)}`}
                  className="btn btn-secondary"
                >
                  Open video page ↗
                </Link>
              </div>
            </div>

            <div className="cta-row">
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => copyUrl("review", published.reviewShareUrl)}
              >
                {copiedKey === "review" ? "Review link copied ✓" : "Copy structured review link"}
              </button>
              <Link
                href={`/review-requests/${encodeURIComponent(published.requestId)}`}
                className="btn btn-sm btn-secondary"
              >
                Open review page ↗
              </Link>
              <button type="button" className="btn btn-sm btn-secondary" onClick={resetWizard}>
                + Add another video
              </button>
            </div>
          </div>

          {published.bounty ? (
            <div className="summary-box">
              <strong>Fund your USDC commenter bounty escrow (ETH or Solana USDC)</strong>
              <p className="muted" style={{ margin: "0.25rem 0 0.5rem", fontSize: "0.86rem" }}>
                Total escrow: <strong>${(published.bounty.amountCents / 100).toFixed(2)} USDC</strong>{" "}
                · Net to commenters:{" "}
                <strong>
                  ${((published.bounty.netPoolCents ?? feeSplit.netPoolCents) / 100).toFixed(2)} USDC
                </strong>{" "}
                ({PLATFORM_FEE_PERCENT}% platform fee). Fund now or share the link immediately and
                fund later.
              </p>
              <SolanaFundButton
                requestId={published.requestId}
                refreshKey={bountyRefreshKey}
                onFunded={() => {
                  setBountyRefreshKey((k) => k + 1);
                  onPublished?.();
                }}
                flash={flash}
              />
            </div>
          ) : null}

          <div>
            <h3 style={{ fontSize: "0.95rem", marginBottom: "0.4rem" }}>Live share page preview</h3>
            <PanoramaCreatorVideo
              compact
              panoramaVideoId={pickPanoramaPlaybackId(published.video)}
              rmvVideoId={published.video.id}
              fallbackBlobUrl={published.video.blob_url || published.video.blobUrl || ""}
              title={published.video.title}
              reviewMode={reviewMode}
              hookSeconds={hookSeconds}
            />
            <CommentProtocolEmbed
              targetUrl={published.videoShareUrl}
              shareUrl={published.videoShareUrl}
              compact
              minHeight={380}
              title={`Comment Protocol discussion for ${published.video.title}`}
            />
          </div>
        </div>
      ) : null}
    </section>
  );
}
