"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { VideoCommentPool } from "@/components/VideoCommentPool";
import { UsdcTipButton } from "@/components/UsdcTipButton";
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
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedKey, setCopiedKey] = useState("");
  const [seekSec, setSeekSec] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletingVideo, setDeletingVideo] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // Visitor one-time access code unlock state
  const [codeInput, setCodeInput] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState("");

  // Owner visibility & one-time access codes management state
  const [codes, setCodes] = useState([]);
  const [freshCodes, setFreshCodes] = useState([]);
  const [codeLabel, setCodeLabel] = useState("");
  const [codeQty, setCodeQty] = useState(1);
  const [managingAccess, setManagingAccess] = useState(false);
  const [accessNotice, setAccessNotice] = useState({ type: "", text: "" });

  const canonicalShareUrl = videoThreadTarget(videoId).id;

  // Read optional #code=RMV-... fragment (preferred) or ?code= query param once on mount
  // and immediately scrub it from the URL bar so one-time codes never linger in history/Referer.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let prefill = "";
    let shouldScrub = false;
    const url = new URL(window.location.href);

    const rawHash = url.hash ? url.hash.replace(/^#/, "") : "";
    if (rawHash) {
      const hashParams = new URLSearchParams(rawHash);
      const hashCode = hashParams.get("code") || "";
      if (hashCode) {
        prefill = hashCode;
        hashParams.delete("code");
        const remainingHash = hashParams.toString();
        url.hash = remainingHash ? `#${remainingHash}` : "";
        shouldScrub = true;
      }
    }

    if (url.searchParams.has("code")) {
      if (!prefill) prefill = url.searchParams.get("code") || "";
      url.searchParams.delete("code");
      shouldScrub = true;
    }

    if (prefill) {
      setCodeInput(prefill.trim().toUpperCase());
    }
    if (shouldScrub) {
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);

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

  const loadOwnerCodes = useCallback(async () => {
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/access-codes`, {
        credentials: "include",
      });
      if (res.ok) {
        const j = await res.json();
        setCodes(j.codes || []);
      }
    } catch {
      // ignore
    }
  }, [videoId]);

  useEffect(() => {
    if (data?.isOwner) {
      void loadOwnerCodes();
    }
  }, [data?.isOwner, loadOwnerCodes]);

  async function copyText(key, text) {
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? "" : curr)), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleUnlock(e) {
    e.preventDefault();
    const clean = codeInput.trim();
    if (!clean) {
      setUnlockError("Enter your one-time access code.");
      return;
    }
    setUnlocking(true);
    setUnlockError("");
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code: clean }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setUnlockError(j.error || "Invalid or already-used access code.");
        return;
      }
      await load();
    } catch (err) {
      setUnlockError(err?.message || "Could not verify access code.");
    } finally {
      setUnlocking(false);
    }
  }

  async function updateVisibility(nextVisibility, nextRequireCode) {
    setManagingAccess(true);
    setAccessNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          visibility: nextVisibility,
          isPublic: nextVisibility === "public",
          requireAccessCode: nextVisibility === "private" ? Boolean(nextRequireCode) : false,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAccessNotice({ type: "error", text: j.error || "Could not update visibility." });
        return;
      }
      setAccessNotice({
        type: "ok",
        text:
          nextVisibility === "public"
            ? "Video is now Public and visible on Watch & Comment / Discover."
            : nextRequireCode
              ? "Video is Private and gated with one-time access codes."
              : "Video is a Private direct link (hidden from the site).",
      });
      await load();
    } catch (err) {
      setAccessNotice({ type: "error", text: err?.message || "Could not update visibility." });
    } finally {
      setManagingAccess(false);
    }
  }

  async function handleGenerateCodes(e) {
    e.preventDefault();
    setManagingAccess(true);
    setAccessNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/access-codes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          count: Number(codeQty) || 1,
          label: codeLabel.trim(),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setAccessNotice({ type: "error", text: j.error || "Could not generate codes." });
        return;
      }
      setFreshCodes((prev) => [...(j.codes || []), ...prev]);
      setCodeLabel("");
      setAccessNotice({
        type: "ok",
        text: `Generated ${j.codes?.length || 1} one-time access code${(j.codes?.length || 1) === 1 ? "" : "s"}. Copy and share before leaving this page.`,
      });
      await loadOwnerCodes();
    } catch (err) {
      setAccessNotice({ type: "error", text: err?.message || "Could not generate codes." });
    } finally {
      setManagingAccess(false);
    }
  }

  async function handleRevokeCode(codeId) {
    setManagingAccess(true);
    try {
      const res = await fetch(
        `/api/videos/${encodeURIComponent(videoId)}/access-codes?codeId=${encodeURIComponent(codeId)}`,
        { method: "DELETE", credentials: "include" },
      );
      if (res.ok) {
        setFreshCodes((prev) => prev.filter((c) => c.id !== codeId));
        await loadOwnerCodes();
      }
    } finally {
      setManagingAccess(false);
    }
  }

  async function handleDeleteVideo() {
    setDeletingVideo(true);
    setDeleteError("");
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`, {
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
  const shareUrl = data.shareUrl || canonicalShareUrl;

  // Locked private video gate (requires one-time access code)
  if (data.locked && data.requiresAccessCode) {
    return (
      <div className="site">
        <SiteHeader />
        <section className="hero section" style={{ maxWidth: 560, margin: "2rem auto" }}>
          <span className="badge badge--warn" style={{ marginBottom: "0.6rem", display: "inline-block" }}>
            🔒 Private Video · One-Time Access Code
          </span>
          <h1 style={{ marginBottom: "0.35rem" }}>{video.title}</h1>
          <p className="muted" style={{ marginTop: 0 }}>
            Shared privately{video.creatorHandle ? ` by ${video.creatorHandle}` : ""}. Enter your one-time access code
            to unlock the video and embedded comment thread. Each code can only be redeemed once.
          </p>

          {unlockError ? (
            <p className="msg error" role="alert">
              {unlockError}
            </p>
          ) : null}

          <form onSubmit={handleUnlock} style={{ marginTop: "1rem" }}>
            <div className="field">
              <label htmlFor="private-access-code">One-time access code</label>
              <input
                id="private-access-code"
                type="text"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="RMV-XXXX-XXXX"
                autoComplete="one-time-code"
                style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", letterSpacing: "0.06em" }}
              />
            </div>
            <div className="cta-row">
              <button type="submit" className="btn btn-primary" disabled={unlocking}>
                {unlocking ? "Unlocking…" : "Unlock Private Video →"}
              </button>
              <Link href="/profile" className="btn btn-secondary">
                Check Direct Messages
              </Link>
            </div>
          </form>
        </section>
      </div>
    );
  }

  const openRequests = (data.reviewRequests || []).filter((r) => r.status === "open");
  const isPrivate = (video.visibility || (video.isPublic ? "public" : "private")) === "private";
  const isCodeGated = isPrivate && Boolean(video.requireAccessCode);

  return (
    <div className="site">
      <SiteHeader />
      <section className="hero section">
        <div className="item-card__head">
          <div>
            <h1 style={{ marginBottom: "0.4rem" }}>{video.title}</h1>
            <div className="cta-row" style={{ marginBottom: "0.5rem" }}>
              <span className={isPrivate ? "badge badge--warn" : "badge badge--ok"}>
                {isPrivate
                  ? isCodeGated
                    ? "🔒 Private · One-time code"
                    : "🔒 Private direct link"
                  : "🌐 Public on site"}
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
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => copyText("share-url", shareUrl)}
            >
              {copiedKey === "share-url" ? "Share link copied ✓" : "Copy share link"}
            </button>
            {!data.isOwner && video.creatorUserId ? (
              <>
                <UsdcTipButton
                  recipientUserId={video.creatorUserId}
                  recipientHandle={video.creatorHandle || "creator"}
                  videoId={video.id}
                  isOwn={data.isOwner}
                  buttonLabel="💰 Tip Creator"
                />
                <Link
                  href={`/profile?dm=${encodeURIComponent(video.creatorUserId)}`}
                  className="btn btn-secondary btn-sm"
                >
                  ✉ Message creator
                </Link>
              </>
            ) : null}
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
            {data.isOwner ? (
              confirmDelete ? (
                <>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={deletingVideo}
                    onClick={handleDeleteVideo}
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
            seekToSeconds={seekSec}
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

      {/* Owner Access Control & One-Time Access Codes Manager */}
      {data.isOwner ? (
        <section className="panel">
          <div className="item-card__head" style={{ marginBottom: "0.5rem" }}>
            <div>
              <h2 style={{ margin: 0 }}>Link Privacy &amp; One-Time Access Codes</h2>
              <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.86rem" }}>
                Switch between a public site listing or a private direct link optionally gated with single-use codes.
              </p>
            </div>
            <Link
              href={`/profile?video=${encodeURIComponent(video.id)}`}
              className="btn btn-primary btn-sm"
            >
              ✉ Invite via Direct Message
            </Link>
          </div>

          {accessNotice.text ? (
            <p
              className={accessNotice.type === "error" ? "msg error" : "msg ok"}
              role={accessNotice.type === "error" ? "alert" : "status"}
            >
              {accessNotice.text}
            </p>
          ) : null}

          <div className="cta-row" style={{ margin: "0.75rem 0" }}>
            <button
              type="button"
              className={!isPrivate ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
              disabled={managingAccess}
              onClick={() => updateVisibility("public", false)}
            >
              🌐 Public on Website
            </button>
            <button
              type="button"
              className={isPrivate && !isCodeGated ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
              disabled={managingAccess}
              onClick={() => updateVisibility("private", false)}
            >
              🔒 Private Direct Link
            </button>
            <button
              type="button"
              className={isCodeGated ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
              disabled={managingAccess}
              onClick={() => updateVisibility("private", true)}
            >
              🔑 Private + One-Time Code Gate
            </button>
          </div>

          {isCodeGated ? (
            <div style={{ marginTop: "0.85rem", paddingTop: "0.85rem", borderTop: "1px dashed rgba(102,148,174,0.3)" }}>
              <form
                onSubmit={handleGenerateCodes}
                style={{ display: "flex", flexWrap: "wrap", gap: "0.55rem", alignItems: "flex-end" }}
              >
                <div className="field" style={{ marginBottom: 0, flex: "1 1 200px" }}>
                  <label htmlFor="code-label">Label (optional)</label>
                  <input
                    id="code-label"
                    type="text"
                    value={codeLabel}
                    onChange={(e) => setCodeLabel(e.target.value)}
                    placeholder="e.g. Discord VIP reviewers"
                    maxLength={120}
                  />
                </div>
                <div className="field" style={{ marginBottom: 0, width: 110 }}>
                  <label htmlFor="code-qty">Quantity</label>
                  <select
                    id="code-qty"
                    value={codeQty}
                    onChange={(e) => setCodeQty(Number(e.target.value))}
                  >
                    <option value={1}>1 code</option>
                    <option value={3}>3 codes</option>
                    <option value={5}>5 codes</option>
                    <option value={10}>10 codes</option>
                  </select>
                </div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={managingAccess}>
                  {managingAccess ? "Generating…" : "+ Generate One-Time Codes"}
                </button>
              </form>

              {freshCodes.length > 0 ? (
                <div className="summary-box" style={{ marginTop: "0.85rem" }}>
                  <strong>Newly generated one-time codes (shown once — copy to share):</strong>
                  <div style={{ display: "grid", gap: "0.45rem", marginTop: "0.55rem" }}>
                    {freshCodes.map((c) => {
                      const directInviteUrl = `${shareUrl}#code=${encodeURIComponent(c.code)}`;
                      return (
                        <div
                          key={c.id}
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            padding: "0.45rem 0.65rem",
                            borderRadius: 8,
                            background: "rgba(255,255,255,0.85)",
                          }}
                        >
                          <span>
                            <code style={{ fontWeight: 800, fontSize: "0.9rem" }}>{c.code}</code>
                            {c.label ? <span className="muted"> · {c.label}</span> : null}
                          </span>
                          <div className="cta-row">
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => copyText(`code-${c.id}`, c.code)}
                            >
                              {copiedKey === `code-${c.id}` ? "Code copied ✓" : "Copy code"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => copyText(`link-${c.id}`, directInviteUrl)}
                            >
                              {copiedKey === `link-${c.id}` ? "Invite link copied ✓" : "Copy unlock link"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {codes.length > 0 ? (
                <div style={{ marginTop: "0.85rem" }}>
                  <p className="muted" style={{ fontSize: "0.84rem", marginBottom: "0.4rem" }}>
                    Issued codes ({codes.length}):
                  </p>
                  <div style={{ display: "grid", gap: "0.4rem" }}>
                    {codes.map((c) => (
                      <div
                        key={c.id}
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          padding: "0.45rem 0.65rem",
                          borderRadius: 8,
                          background: "rgba(255,255,255,0.65)",
                          border: "1px solid rgba(102,148,174,0.2)",
                        }}
                      >
                        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                          <code>{c.codePrefix}</code>
                          <span
                            className={
                              c.status === "active"
                                ? "badge badge--ok"
                                : c.status === "redeemed"
                                  ? "badge badge--muted"
                                  : "badge badge--warn"
                            }
                          >
                            {c.status}
                          </span>
                          {c.label ? <span className="muted">{c.label}</span> : null}
                          {c.redeemedByHandle ? (
                            <span className="muted">· used by {c.redeemedByHandle}</span>
                          ) : null}
                        </div>
                        {c.status === "active" ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            disabled={managingAccess}
                            onClick={() => handleRevokeCode(c.id)}
                          >
                            Revoke
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <VideoCommentPool
        requestId={openRequests[0]?.id || data.bounty?.reviewRequestId || data.reviewRequests?.[0]?.id || ""}
        videoId={video.id}
        videoTitle={video.title}
        shareUrl={shareUrl}
        isOwner={Boolean(data.isOwner)}
        bounty={data.bounty}
        onSeekSeconds={(sec) =>
          setSeekSec((prev) => ({ seconds: Number(sec) || 0, nonce: (prev?.nonce || 0) + 1 }))
        }
        onPoolChanged={() => void load()}
      />
    </div>
  );
}
