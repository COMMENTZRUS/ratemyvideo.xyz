"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePrivy, useSignMessage, useWallets } from "@privy-io/react-auth";
import { hookClipUrl } from "@/lib/rmv/hookClip";
import { PlatformPanel } from "@/components/PlatformPanel";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import {
  fetchReviewRequestComments,
  postReviewRequestComment,
  voteProtocolComment,
} from "@/lib/commentProtocol/adapter";
import { pickPanoramaPlaybackId, pickRmvVideoIdForPlayback } from "@/lib/panoramaMarket";

async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to create session");
  }
}

const SCORE_KEYS = ["hook", "pacing", "clarity", "emotion", "conversion"];

const SCORE_LABELS = {
  hook: "Hook",
  pacing: "Pacing",
  clarity: "Clarity",
  emotion: "Emotion",
  conversion: "Conversion / CTA",
};

function defaultScores() {
  return Object.fromEntries(SCORE_KEYS.map((k) => [k, 3]));
}

function pickVideoUrl(row) {
  return row.video_blob_url || row.blob_url || row.blobUrl || "";
}

function pickPlayableUrl(row) {
  const url = pickVideoUrl(row);
  if (!url) return "";
  const mode = row.review_mode || row.reviewMode || "full";
  const sec = row.hook_seconds ?? row.hookSeconds ?? 10;
  if (mode === "hook") return hookClipUrl(url, sec);
  return url;
}

export function DashboardClient() {
  if (!(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim()) {
    return (
      <div className="dashboard">
        <p>Set NEXT_PUBLIC_PRIVY_APP_ID to use the dashboard with Privy.</p>
        <Link href="/">Home</Link>
      </div>
    );
  }
  return <DashboardInner />;
}

function DashboardInner() {
  const privy = usePrivy();
  const { signMessage } = useSignMessage();
  const { wallets } = useWallets();
  const [sessionUser, setSessionUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState({ type: "", text: "" });

  const [videos, setVideos] = useState([]);
  const [myRequests, setMyRequests] = useState([]);
  const [openRequests, setOpenRequests] = useState([]);

  const [file, setFile] = useState(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploading, setUploading] = useState(false);

  const [reqVideoId, setReqVideoId] = useState("");
  const [goals, setGoals] = useState("");
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [submittingReq, setSubmittingReq] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [templateSlug, setTemplateSlug] = useState("general");
  const [reviewMode, setReviewMode] = useState("full");
  const [hookSeconds, setHookSeconds] = useState(10);
  const [audienceJsonText, setAudienceJsonText] = useState("{}");

  const [abCampaigns, setAbCampaigns] = useState([]);
  const [abTitle, setAbTitle] = useState("Hook A/B");
  const [abVideoA, setAbVideoA] = useState("");
  const [abVideoB, setAbVideoB] = useState("");
  const [abLabelA, setAbLabelA] = useState("A");
  const [abLabelB, setAbLabelB] = useState("B");
  const [abGoals, setAbGoals] = useState("");
  const [submittingAb, setSubmittingAb] = useState(false);

  const [reviewerProfile, setReviewerProfile] = useState(null);
  const [reviewBodies, setReviewBodies] = useState({});
  const [scoresByReq, setScoresByReq] = useState({});
  const [keepByReq, setKeepByReq] = useState({});
  const [summaryJson, setSummaryJson] = useState("");
  const [benchmarkJson, setBenchmarkJson] = useState("");
  const [loadingInsight, setLoadingInsight] = useState("");
  const [submittingReviewId, setSubmittingReviewId] = useState("");
  const [expandedRequestId, setExpandedRequestId] = useState("");
  const [expandedReviews, setExpandedReviews] = useState([]);
  const [protocolComments, setProtocolComments] = useState([]);
  const [watchingRequestId, setWatchingRequestId] = useState("");

  const solanaWallet =
    wallets.find((w) => w.chainType === "solana") ?? wallets[0] ?? null;

  async function registerPanoramaAfterUpload(videoId, title, blobUrl, fileMeta = {}) {
    try {
      const res = await fetch("/api/panorama/register-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          videoId,
          title,
          blobUrl,
          filename: fileMeta.filename,
          mimeType: fileMeta.mimeType,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return null;
      return j.panoramaVideoId || null;
    } catch {
      return null;
    }
  }

  const flash = useCallback((type, text) => {
    setMsg({ type, text });
    if (text) {
      setTimeout(() => setMsg({ type: "", text: "" }), 6000);
    }
  }, []);

  const loadSession = useCallback(async () => {
    const res = await fetch("/api/session", { credentials: "include" });
    if (!res.ok) {
      setSessionUser(null);
      return null;
    }
    const data = await res.json();
    setSessionUser(data.user);
    return data.user;
  }, []);

  const refreshLists = useCallback(async () => {
    const u = await loadSession();
    if (!u) {
      setVideos([]);
      setMyRequests([]);
      setOpenRequests([]);
      setTemplates([]);
      setReviewerProfile(null);
      setAbCampaigns([]);
      return;
    }
    const [vRes, mineRes, openRes, tplRes, profRes, abRes] = await Promise.all([
      fetch("/api/videos", { credentials: "include" }),
      fetch("/api/review-requests?scope=mine", { credentials: "include" }),
      fetch("/api/review-requests?scope=open", { credentials: "include" }),
      fetch("/api/review-templates", { credentials: "include" }),
      fetch("/api/reviewer-profile", { credentials: "include" }),
      fetch("/api/ab-campaigns", { credentials: "include" }),
    ]);
    if (vRes.ok) {
      const j = await vRes.json();
      setVideos(j.videos || []);
    }
    if (mineRes.ok) {
      const j = await mineRes.json();
      setMyRequests(j.requests || []);
    }
    if (openRes.ok) {
      const j = await openRes.json();
      setOpenRequests(j.requests || []);
    }
    if (tplRes.ok) {
      const j = await tplRes.json();
      setTemplates(j.templates || []);
    }
    if (profRes.ok) {
      const j = await profRes.json();
      setReviewerProfile(j.profile);
    }
    if (abRes.ok) {
      const j = await abRes.json();
      setAbCampaigns(j.campaigns || []);
    }
  }, [loadSession]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await loadSession();
      setLoading(false);
    })();
  }, [loadSession]);

  useEffect(() => {
    if (sessionUser) {
      refreshLists();
    }
  }, [sessionUser, refreshLists]);

  async function connectServerSession() {
    flash("", "");
    if (!privy.authenticated) {
      await privy.login();
    }
    const u = privy.user;
    if (!u?.id) {
      flash("error", "Privy did not return a user.");
      return;
    }
    const accessToken = (await privy.getAccessToken?.()) || "";
    await createServerSession({
      privyUserId: u.id,
      email: u.email?.address ?? "",
      wallet: u.wallet?.address ?? "",
      accessToken,
    });
    await loadSession();
    await refreshLists();
    flash("ok", "Connected. You can upload and create review requests.");
  }

  async function logout() {
    await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
    await privy.logout?.();
    setSessionUser(null);
    setVideos([]);
    setMyRequests([]);
    setOpenRequests([]);
  }

  async function runUpload(e) {
    e.preventDefault();
    if (!sessionUser) {
      flash("error", "Connect your session first.");
      return;
    }
    if (!file) {
      flash("error", "Choose a video file.");
      return;
    }
    if (!uploadTitle.trim()) {
      flash("error", "Title is required.");
      return;
    }
    setUploading(true);
    flash("", "");
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ filename: file.name }),
      });
      if (!signRes.ok) throw new Error("Sign failed");
      const sign = await signRes.json();
      const maxB = Number(sign.maxBytes || 0);
      if (maxB > 0 && file.size > maxB) {
        throw new Error(`File exceeds limit (${Math.round(maxB / (1024 * 1024))} MB).`);
      }
      let blobUrl = "";
      if (sign.provider === "vercel-blob" && sign.clientToken) {
        const { upload } = await import("@vercel/blob/client");
        const uploaded = await upload(sign.storageKey, file, {
          access: "public",
          token: sign.clientToken,
        });
        blobUrl = uploaded.url;
      } else {
        flash("error", sign.note || "Blob token not configured; cannot upload binary.");
        setUploading(false);
        return;
      }
      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          storageKey: sign.storageKey,
          blobUrl,
          title: uploadTitle.trim(),
          description: uploadDesc.trim(),
          filename: file.name,
          mimeType: file.type || "video/mp4",
        }),
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok) throw new Error(vJson.error || "Saving video failed");
      const savedVideo = vJson.video;
      if (savedVideo?.id) {
        await registerPanoramaAfterUpload(savedVideo.id, uploadTitle.trim(), blobUrl, {
          filename: file.name,
          mimeType: file.type || "video/mp4",
        });
      }
      setFile(null);
      setUploadTitle("");
      setUploadDesc("");
      await refreshLists();
      const panoNote =
        vJson.panorama?.ok && vJson.panorama?.panoramaVideoId
          ? " Registered with Panorama for ad-backed playback."
          : "";
      flash("ok", `Video saved.${panoNote}`);
    } catch (err) {
      flash("error", err?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function createRequest(e) {
    e.preventDefault();
    if (!reqVideoId) {
      flash("error", "Pick a video for this request.");
      return;
    }
    let audienceJson = {};
    if (audienceJsonText.trim()) {
      try {
        audienceJson = JSON.parse(audienceJsonText);
        if (audienceJson === null || typeof audienceJson !== "object" || Array.isArray(audienceJson)) {
          throw new Error("Audience must be a JSON object");
        }
      } catch (e) {
        flash("error", e?.message || "Invalid audience JSON");
        return;
      }
    }
    setSubmittingReq(true);
    flash("", "");
    try {
      const res = await fetch("/api/review-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          videoId: reqVideoId,
          goals: goals.trim(),
          reviewerTarget: Number(reviewerTarget) || 10,
          templateSlug,
          reviewMode,
          hookSeconds: Number(hookSeconds) || 10,
          audienceJson,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Request failed");
      }
      setGoals("");
      await refreshLists();
      flash("ok", "Review request published.");
    } catch (err) {
      flash("error", err?.message || "Could not create request");
    } finally {
      setSubmittingReq(false);
    }
  }

  function setScoreForRequest(requestId, key, val) {
    setScoresByReq((prev) => ({
      ...prev,
      [requestId]: { ...defaultScores(), ...prev[requestId], [key]: Number(val) },
    }));
  }

  async function submitReview(requestId) {
    const body = (reviewBodies[requestId] || "").trim();
    if (body.length < 10) {
      flash("error", "Review must be at least 10 characters.");
      return;
    }
    const walletAddress = solanaWallet?.address || privy.user?.wallet?.address || "";
    if (!walletAddress) {
      flash("error", "Connect a wallet in Privy to sign reviews on Comment Protocol.");
      await privy.login();
      return;
    }
    const scores = { ...defaultScores(), ...scoresByReq[requestId] };
    const keepWatching = keepByReq[requestId] || "maybe";
    setSubmittingReviewId(requestId);
    flash("", "");
    try {
      const accessToken = (await privy.getAccessToken?.()) || "";
      const protocolResult = await postReviewRequestComment({
        requestId,
        body,
        walletAddress,
        accessToken,
        signMessage: async (message, address) => {
          const { signature } = await signMessage({ message }, { address, uiOptions: { showWalletUIs: false } });
          return signature;
        },
      });
      const res = await fetch(`/api/review-requests/${requestId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          body,
          scores,
          keepWatching,
          protocolCommentId: protocolResult.id || "",
          protocolCid: protocolResult.cid || "",
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Submit failed");
      setReviewBodies((prev) => ({ ...prev, [requestId]: "" }));
      await refreshLists();
      flash("ok", `Review submitted on Comment Protocol (${j.reviewCount} total).`);
    } catch (err) {
      flash("error", err?.message || "Could not submit review");
    } finally {
      setSubmittingReviewId("");
    }
  }

  async function upvoteProtocolComment(commentId) {
    try {
      const accessToken = (await privy.getAccessToken?.()) || "";
      if (!accessToken) {
        flash("error", "Sign in to vote on reviews.");
        return;
      }
      await voteProtocolComment(commentId, true, accessToken);
      if (expandedRequestId) {
        const comments = await fetchReviewRequestComments(expandedRequestId);
        setProtocolComments(comments);
      }
    } catch (e) {
      flash("error", e?.message || "Vote failed");
    }
  }

  async function createAbCampaignSubmit(e) {
    e.preventDefault();
    if (!abVideoA || !abVideoB || abVideoA === abVideoB) {
      flash("error", "Pick two different videos for A/B.");
      return;
    }
    setSubmittingAb(true);
    flash("", "");
    try {
      const res = await fetch("/api/ab-campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: abTitle.trim() || "A/B test",
          goals: abGoals.trim(),
          reviewerTarget: Number(reviewerTarget) || 10,
          templateSlug,
          reviewMode,
          hookSeconds: Number(hookSeconds) || 10,
          variants: [
            { videoId: abVideoA, label: abLabelA.trim() || "A" },
            { videoId: abVideoB, label: abLabelB.trim() || "B" },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "A/B create failed");
      setAbGoals("");
      await refreshLists();
      flash("ok", `A/B campaign created (${j.campaignId}). Each variant has its own review request.`);
    } catch (err) {
      flash("error", err?.message || "Could not create A/B campaign");
    } finally {
      setSubmittingAb(false);
    }
  }

  async function reportOpenRequest(requestId) {
    const reason = window.prompt("Report this review request (min 3 chars)", "policy or safety concern");
    if (!reason || reason.length < 3) return;
    flash("", "");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ targetType: "review_request", targetId: requestId, reason }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Report failed");
      flash("ok", "Report submitted.");
    } catch (e) {
      flash("error", e?.message || "Could not submit report");
    }
  }

  async function toggleReviews(requestId) {
    if (expandedRequestId === requestId) {
      setExpandedRequestId("");
      setExpandedReviews([]);
      setProtocolComments([]);
      setSummaryJson("");
      setBenchmarkJson("");
      return;
    }
    const [res, protocol] = await Promise.all([
      fetch(`/api/review-requests/${requestId}/reviews`, { credentials: "include" }),
      fetchReviewRequestComments(requestId).catch(() => []),
    ]);
    if (!res.ok) {
      flash("error", "Could not load reviews.");
      return;
    }
    const data = await res.json();
    setExpandedRequestId(requestId);
    setExpandedReviews(data.reviews || []);
    setProtocolComments(protocol);
    setSummaryJson("");
    setBenchmarkJson("");
  }

  function mergedReviewsForDisplay() {
    const scoresByProtocolId = new Map();
    for (const rev of expandedReviews) {
      const pid = rev.protocol_comment_id || rev.protocolCommentId;
      if (pid) scoresByProtocolId.set(pid, rev);
    }
    if (protocolComments.length > 0) {
      return protocolComments.map((c) => {
        const meta = scoresByProtocolId.get(c._id);
        return {
          id: c._id,
          author: c.author,
          body: c.comment,
          points: c.points,
          scores: meta?.scores,
          keep_watching: meta?.keep_watching || meta?.keepWatching,
          source: "protocol",
        };
      });
    }
    return expandedReviews.map((rev) => ({
      id: rev.id,
      author: rev.reviewer_email || rev.reviewer_user_id,
      body: rev.body,
      points: null,
      scores: rev.scores,
      keep_watching: rev.keep_watching,
      source: "postgres",
    }));
  }

  async function loadSummary(requestId) {
    setLoadingInsight("summary");
    flash("", "");
    try {
      const res = await fetch(`/api/review-requests/${requestId}/summary`, { credentials: "include" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Summary failed");
      setSummaryJson(JSON.stringify(j.summary, null, 2));
    } catch (e) {
      flash("error", e?.message || "Summary failed");
    } finally {
      setLoadingInsight("");
    }
  }

  async function loadBenchmark(requestId) {
    setLoadingInsight("benchmark");
    flash("", "");
    try {
      const res = await fetch(`/api/review-requests/${requestId}/benchmark`, { credentials: "include" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Benchmark failed");
      setBenchmarkJson(JSON.stringify(j, null, 2));
    } catch (e) {
      flash("error", e?.message || "Benchmark failed");
    } finally {
      setLoadingInsight("");
    }
  }

  async function loadAbInsight(campaignId) {
    setLoadingInsight("ab");
    flash("", "");
    try {
      const res = await fetch(`/api/ab-campaigns/${campaignId}`, { credentials: "include" });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Insight failed");
      flash("ok", j.suggestedWinner ? `Suggested winner: ${j.suggestedWinner.label}` : "Not enough scored reviews yet to call a winner.");
    } catch (e) {
      flash("error", e?.message || "Insight failed");
    } finally {
      setLoadingInsight("");
    }
  }

  if (loading) {
    return (
      <div className="dashboard">
        <p className="muted">Loading…</p>
      </div>
    );
  }

  return (
    <div className="dashboard">
      <nav className="nav-top" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
        <Link href="/">← Marketing</Link>
        <Link href="/demo">Demo</Link>
        <Link href="/dashboard">Dashboard</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/admin">Admin</Link>
        <Link href="/discover">Discover</Link>
      </nav>

      <h1>creator + reviewer studio</h1>
      <ProtocolShowcase compact />

      {msg.text ? <p className={`msg ${msg.type}`}>{msg.text}</p> : null}

      <section className="panel">
        <h2>1. Session</h2>
        {!sessionUser ? (
          <div>
            <p className="muted">Sign in with Privy, then mint a server session cookie for API calls.</p>
            <button type="button" className="btn btn-primary" onClick={connectServerSession}>
              {privy.authenticated ? "Create server session" : "Login with Privy"}
            </button>
          </div>
        ) : (
          <div>
            <p>
              Logged in as <strong>{sessionUser.email || sessionUser.privyUserId}</strong>
            </p>
            {reviewerProfile ? (
              <p className="muted" style={{ marginTop: "0.35rem" }}>
                Reviewer stats: {reviewerProfile.reviews_completed ?? 0} reviews completed · credibility{" "}
                {Number(reviewerProfile.credibility_score ?? 0).toFixed(1)} / 99
              </p>
            ) : null}
            <button type="button" className="btn btn-secondary" onClick={logout}>
              Logout
            </button>
          </div>
        )}
      </section>

      {sessionUser ? (
        <>
          <section className="panel">
            <h2>2. Upload video (Vercel Blob)</h2>
            <p className="muted">Requires BLOB_READ_WRITE_TOKEN on the project.</p>
            <form onSubmit={runUpload}>
              <div className="field">
                <label htmlFor="vf">Video file</label>
                <input
                  id="vf"
                  type="file"
                  accept=".mp4,.webm,.mov,.mkv,video/*"
                  onChange={(ev) => setFile(ev.target.files?.[0] || null)}
                />
              </div>
              <div className="field">
                <label htmlFor="vt">Title</label>
                <input id="vt" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="vd">Description</label>
                <textarea id="vd" value={uploadDesc} onChange={(e) => setUploadDesc(e.target.value)} />
              </div>
              <button className="btn btn-primary" type="submit" disabled={uploading}>
                {uploading ? "Uploading…" : "Upload & save"}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>3. Request reviewers</h2>
            <form onSubmit={createRequest}>
              <div className="field">
                <label htmlFor="rv">Video</label>
                <select id="rv" value={reqVideoId} onChange={(e) => setReqVideoId(e.target.value)}>
                  <option value="">Select a saved video</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="tpl">Review template</label>
                <select id="tpl" value={templateSlug} onChange={(e) => setTemplateSlug(e.target.value)}>
                  {templates.length === 0 ? (
                    <option value="general">General (loading templates…)</option>
                  ) : (
                    templates.map((t) => (
                      <option key={t.slug} value={t.slug}>
                        {t.name} ({t.category})
                      </option>
                    ))
                  )}
                </select>
                {templates.find((t) => t.slug === templateSlug)?.dropoff_prompt ? (
                  <p className="muted" style={{ marginTop: "0.35rem", fontSize: "0.9rem" }}>
                    Drop-off prompt: {templates.find((t) => t.slug === templateSlug).dropoff_prompt}
                  </p>
                ) : null}
              </div>
              <div className="field">
                <span>Review mode</span>
                <div style={{ display: "flex", gap: "1rem", marginTop: "0.25rem" }}>
                  <label>
                    <input
                      type="radio"
                      name="reviewMode"
                      checked={reviewMode === "full"}
                      onChange={() => setReviewMode("full")}
                    />{" "}
                    Full video
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="reviewMode"
                      checked={reviewMode === "hook"}
                      onChange={() => setReviewMode("hook")}
                    />{" "}
                    Hook only (first seconds)
                  </label>
                </div>
              </div>
              {reviewMode === "hook" ? (
                <div className="field">
                  <label htmlFor="hs">Hook length (seconds, 3–120)</label>
                  <input
                    id="hs"
                    type="number"
                    min={3}
                    max={120}
                    value={hookSeconds}
                    onChange={(e) => setHookSeconds(e.target.value)}
                  />
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="aud">Audience descriptor (JSON, optional — e.g. simulated targeting)</label>
                <textarea
                  id="aud"
                  value={audienceJsonText}
                  onChange={(e) => setAudienceJsonText(e.target.value)}
                  placeholder='{"age":"25-34","interest":"sports"}'
                  rows={2}
                />
              </div>
              <div className="field">
                <label htmlFor="goals">Goals / prompt for reviewers</label>
                <textarea
                  id="goals"
                  value={goals}
                  onChange={(e) => setGoals(e.target.value)}
                  placeholder="e.g. Focus on hook in first 5s, pacing in act 2, and audio clarity."
                />
              </div>
              <div className="field">
                <label htmlFor="rt">Reviewer target (auto-closes at this count)</label>
                <input
                  id="rt"
                  type="number"
                  min={1}
                  max={500}
                  value={reviewerTarget}
                  onChange={(e) => setReviewerTarget(e.target.value)}
                />
              </div>
              <button className="btn btn-primary" type="submit" disabled={submittingReq}>
                {submittingReq ? "Publishing…" : "Publish review request"}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>3b. A/B video test (two variants)</h2>
            <p className="muted">
              Creates one campaign and two parallel review requests (same goals, template, and reviewer target per
              variant). Compare results in “Your review requests” and use “Winner preview” below.
            </p>
            <form onSubmit={createAbCampaignSubmit}>
              <div className="field">
                <label htmlFor="abt">Campaign title</label>
                <input id="abt" value={abTitle} onChange={(e) => setAbTitle(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="aba">Variant A — video</label>
                <select id="aba" value={abVideoA} onChange={(e) => setAbVideoA(e.target.value)}>
                  <option value="">Select video</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="abala">Variant A label</label>
                <input id="abala" value={abLabelA} onChange={(e) => setAbLabelA(e.target.value)} maxLength={32} />
              </div>
              <div className="field">
                <label htmlFor="abb">Variant B — video</label>
                <select id="abb" value={abVideoB} onChange={(e) => setAbVideoB(e.target.value)}>
                  <option value="">Select video</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="ablb">Variant B label</label>
                <input id="ablb" value={abLabelB} onChange={(e) => setAbLabelB(e.target.value)} maxLength={32} />
              </div>
              <div className="field">
                <label htmlFor="abg">Goals (shared across variants)</label>
                <textarea id="abg" value={abGoals} onChange={(e) => setAbGoals(e.target.value)} />
              </div>
              <button className="btn btn-primary" type="submit" disabled={submittingAb}>
                {submittingAb ? "Creating…" : "Create A/B campaign"}
              </button>
            </form>
            {abCampaigns.length > 0 ? (
              <div style={{ marginTop: "1rem" }}>
                <h3 style={{ fontSize: "0.95rem" }}>Your A/B campaigns</h3>
                <ul>
                  {abCampaigns.map((c) => (
                    <li key={c.id} style={{ marginBottom: "0.5rem" }}>
                      <strong>{c.title}</strong>{" "}
                      <button type="button" className="btn btn-secondary" onClick={() => loadAbInsight(c.id)}>
                        Winner preview
                      </button>
                      <div className="muted" style={{ fontSize: "0.85rem" }}>
                        {(c.variants || []).map((v) => (
                          <span key={v.id || v.review_request_id} style={{ marginRight: "0.75rem" }}>
                            {v.label}: request {v.review_request_id || v.reviewRequestId}
                          </span>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>

          <section className="panel">
            <h2>4. Your review requests</h2>
            {myRequests.length === 0 ? (
              <p className="muted">None yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Video</th>
                      <th>Template</th>
                      <th>Mode</th>
                      <th>A/B</th>
                      <th>Status</th>
                      <th>Progress</th>
                      <th>Goals</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {myRequests.map((r) => (
                      <tr key={r.id}>
                        <td>{r.video_title}</td>
                        <td>{r.template_slug || r.templateSlug || "—"}</td>
                        <td>
                          {r.review_mode || r.reviewMode || "full"}
                          {(r.review_mode || r.reviewMode) === "hook"
                            ? ` (${r.hook_seconds ?? r.hookSeconds ?? 10}s)`
                            : ""}
                        </td>
                        <td>{r.ab_label || r.abLabel || "—"}</td>
                        <td>{r.status}</td>
                        <td>
                          {r.review_count ?? 0} / {r.reviewer_target ?? r.reviewerTarget}
                        </td>
                        <td style={{ maxWidth: 220 }}>{r.goals}</td>
                        <td>
                          <button type="button" className="btn btn-secondary" onClick={() => toggleReviews(r.id)}>
                            {expandedRequestId === r.id ? "Hide reviews" : "View reviews"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {expandedRequestId ? (
                  <div style={{ marginTop: "0.75rem" }}>
                    <h3 style={{ fontSize: "0.95rem" }}>Reviews</h3>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.5rem" }}>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!!loadingInsight}
                        onClick={() => loadSummary(expandedRequestId)}
                      >
                        {loadingInsight === "summary" ? "Summarizing…" : "AI summary (top issues / strengths)"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!!loadingInsight}
                        onClick={() => loadBenchmark(expandedRequestId)}
                      >
                        {loadingInsight === "benchmark" ? "Loading…" : "Benchmark (illustrative %)"}
                      </button>
                    </div>
                    {summaryJson ? (
                      <pre style={{ fontSize: "0.8rem", overflow: "auto", maxHeight: 240 }}>{summaryJson}</pre>
                    ) : null}
                    {benchmarkJson ? (
                      <pre style={{ fontSize: "0.8rem", overflow: "auto", maxHeight: 200 }}>{benchmarkJson}</pre>
                    ) : null}
                    {mergedReviewsForDisplay().length === 0 ? (
                      <p className="muted">No reviews yet.</p>
                    ) : (
                      <ul>
                        {mergedReviewsForDisplay().map((rev) => (
                          <li key={rev.id} style={{ marginBottom: "0.6rem" }}>
                            <span className="muted">{rev.author}</span>
                            {rev.source === "protocol" ? (
                              <span className="muted"> · Comment Protocol</span>
                            ) : null}
                            {typeof rev.points === "number" ? (
                              <span className="muted"> · score {rev.points}</span>
                            ) : null}
                            {rev.keep_watching ? (
                              <span className="muted"> · keep watching: {rev.keep_watching}</span>
                            ) : null}
                            {rev.scores && Object.keys(rev.scores).length > 0 ? (
                              <div className="muted" style={{ fontSize: "0.85rem" }}>
                                Scores: {JSON.stringify(rev.scores)}
                              </div>
                            ) : null}
                            <div>{rev.body}</div>
                            {rev.source === "protocol" ? (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ marginTop: 4, fontSize: "0.8rem" }}
                                onClick={() => upvoteProtocolComment(rev.id)}
                              >
                                Upvote
                              </button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          <section className="panel">
            <h2>5. Open requests (review others)</h2>
            {openRequests.length === 0 ? (
              <p className="muted">No open requests from other users.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Video</th>
                      <th>Watch</th>
                      <th>Goals</th>
                      <th>Progress</th>
                      <th>Your review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openRequests.map((r) => {
                      const url = pickPlayableUrl(r);
                      const tpl = r.template_slug || r.templateSlug;
                      const panoramaId = pickPanoramaPlaybackId(r);
                      const rmvVideoId = pickRmvVideoIdForPlayback(r);
                      const canPanorama = Boolean(panoramaId || rmvVideoId || r.video_id);
                      return (
                        <tr key={r.id}>
                          <td>
                            {r.video_title}
                            {tpl ? (
                              <div className="muted" style={{ fontSize: "0.8rem" }}>
                                {tpl} · {(r.review_mode || r.reviewMode) === "hook" ? "hook test" : "full"}
                              </div>
                            ) : null}
                          </td>
                          <td>
                            {canPanorama ? (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ fontSize: "0.85rem" }}
                                onClick={() =>
                                  setWatchingRequestId((prev) => (prev === r.id ? "" : r.id))
                                }
                              >
                                {watchingRequestId === r.id ? "Hide player" : "Watch"}
                              </button>
                            ) : url ? (
                              <a href={url} target="_blank" rel="noreferrer">
                                Open
                              </a>
                            ) : (
                              <span className="muted">—</span>
                            )}
                            {watchingRequestId === r.id ? (
                              <PanoramaCreatorVideo
                                compact
                                panoramaVideoId={panoramaId}
                                rmvVideoId={rmvVideoId || r.video_id}
                              />
                            ) : null}
                          </td>
                          <td style={{ maxWidth: 200 }}>{r.goals}</td>
                          <td>
                            {r.review_count ?? 0} / {r.reviewer_target ?? r.reviewerTarget}
                          </td>
                          <td>
                            <div className="muted" style={{ fontSize: "0.8rem", marginBottom: 4 }}>
                              Would you keep watching?
                            </div>
                            <select
                              value={keepByReq[r.id] || "maybe"}
                              onChange={(e) =>
                                setKeepByReq((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                              style={{ marginBottom: 8, maxWidth: 320 }}
                            >
                              <option value="yes">Yes</option>
                              <option value="maybe">Maybe</option>
                              <option value="no">No</option>
                            </select>
                            <div className="muted" style={{ fontSize: "0.8rem", marginBottom: 4 }}>
                              Weighted scores (1–5)
                            </div>
                            <div style={{ display: "grid", gap: 6, maxWidth: 320 }}>
                              {SCORE_KEYS.map((k) => (
                                <label key={k} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                  <span style={{ flex: "0 0 7rem", fontSize: "0.85rem" }}>{SCORE_LABELS[k]}</span>
                                  <input
                                    type="range"
                                    min={1}
                                    max={5}
                                    value={scoresByReq[r.id]?.[k] ?? 3}
                                    onChange={(e) => setScoreForRequest(r.id, k, e.target.value)}
                                  />
                                  <span style={{ width: "1.25rem" }}>{scoresByReq[r.id]?.[k] ?? 3}</span>
                                </label>
                              ))}
                            </div>
                            <textarea
                              style={{ minHeight: 72, width: "100%", maxWidth: 320, marginTop: 8 }}
                              value={reviewBodies[r.id] || ""}
                              onChange={(e) =>
                                setReviewBodies((prev) => ({
                                  ...prev,
                                  [r.id]: e.target.value,
                                }))
                              }
                              placeholder="At least 10 characters…"
                            />
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ marginTop: 6 }}
                              disabled={submittingReviewId === r.id}
                              onClick={() => submitReview(r.id)}
                            >
                              {submittingReviewId === r.id ? "Sending…" : "Submit review"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ marginTop: 6, marginLeft: 6 }}
                              onClick={() => reportOpenRequest(r.id)}
                            >
                              Report request
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <PlatformPanel flash={flash} videos={videos} myRequests={myRequests} refreshLists={refreshLists} />
        </>
      ) : null}
    </div>
  );
}
