"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy, useSignMessage, useWallets } from "@privy-io/react-auth";
import { useSolanaWallets } from "@privy-io/react-auth/solana";
import { put } from "@vercel/blob/client";
import bs58 from "bs58";
import { PlatformPanel } from "@/components/PlatformPanel";
import { ThumbnailTestsPanel } from "@/components/ThumbnailTestsPanel";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import { ProtocolThread } from "@/components/ProtocolThread";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import { CreateVideoLinkWizard } from "@/components/CreateVideoLinkWizard";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import { SiteHeader } from "@/components/SiteHeader";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import {
  fetchReviewRequestThread,
  postReviewRequestComment,
} from "@/lib/commentProtocol/adapter";
import { clearWebDelegatedSession } from "@/lib/commentProtocol/webSessionKey";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";
import { pickPanoramaPlaybackId, pickRmvVideoIdForPlayback } from "@/lib/panoramaMarket";

const SCORE_DIMS = [
  { key: "hook", label: "Hook (opening)" },
  { key: "pacing", label: "Pacing" },
  { key: "clarity", label: "Clarity" },
  { key: "emotion", label: "Emotion" },
  { key: "conversion", label: "Conversion / CTA" },
];

const DEFAULT_SCORES = { hook: 3, pacing: 3, clarity: 3, emotion: 3, conversion: 3 };

const TABS = [
  { id: "publish", label: "Publish Video Link" },
  { id: "videos", label: "My Videos" },
  { id: "requests", label: "Requests & A/B" },
  { id: "queue", label: "Review Queue" },
  { id: "thumbnails", label: "Thumbnail Tests" },
  { id: "payouts", label: "Payouts & Profile" },
];

async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Session creation failed");
  }
}

export function DashboardClient() {
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  if (!hasPrivy) {
    return (
      <div className="dashboard">
        <SiteHeader />
        <h1>Dashboard</h1>
        <section className="panel">
          <p className="muted">
            Sign-in is not configured in this environment yet. Once authentication is enabled, you can upload videos,
            publish review requests, and review other creators&apos; cuts here.
          </p>
        </section>
      </div>
    );
  }
  return <DashboardInner />;
}

function DashboardInner() {
  const privy = usePrivy();
  const { signMessage: signEvmMessage } = useSignMessage();
  const { wallets: evmWallets } = useWallets();
  const { wallets: solanaWallets } = useSolanaWallets();

  const [activeTab, setActiveTab] = useState("publish");
  const [wizardResetKey, setWizardResetKey] = useState(0);
  const [sessionUser, setSessionUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [syncingSession, setSyncingSession] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const toastTimerRef = useRef(null);
  const autoSyncTriedRef = useRef("");
  const fileInputRef = useRef(null);

  const [videos, setVideos] = useState([]);
  const [myRequests, setMyRequests] = useState([]);
  const [openRequests, setOpenRequests] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [reviewerProfile, setReviewerProfile] = useState(null);
  const [abCampaigns, setAbCampaigns] = useState([]);

  // Upload form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [previewVideoId, setPreviewVideoId] = useState("");

  // Request creation form
  const [reqVideoId, setReqVideoId] = useState("");
  const [goals, setGoals] = useState("");
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [templateSlug, setTemplateSlug] = useState("general");
  const [reviewMode, setReviewMode] = useState("full");
  const [hookSeconds, setHookSeconds] = useState(10);
  const [creatingReq, setCreatingReq] = useState(false);

  // A/B campaign form (dedicated state, never borrows Request form state)
  const [abTitle, setAbTitle] = useState("");
  const [abVideoA, setAbVideoA] = useState("");
  const [abVideoB, setAbVideoB] = useState("");
  const [abGoals, setAbGoals] = useState("");
  const [abTarget, setAbTarget] = useState(10);
  const [abMode, setAbMode] = useState("full");
  const [abHookSec, setAbHookSec] = useState(10);
  const [creatingAb, setCreatingAb] = useState(false);
  const [abInsight, setAbInsight] = useState(null);
  const [loadingAbId, setLoadingAbId] = useState("");

  // Expanded request details, summary, readiness, bounties
  const [expandedRequestId, setExpandedRequestId] = useState("");
  const [expandedReviews, setExpandedReviews] = useState([]);
  const [summaryData, setSummaryData] = useState(null);
  const [readinessData, setReadinessData] = useState(null);
  const [loadingInsight, setLoadingInsight] = useState("");
  const [bountyDrafts, setBountyDrafts] = useState({});
  const [bountyRefreshKey, setBountyRefreshKey] = useState(0);
  const [busyAction, setBusyAction] = useState("");
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState("");

  // Review queue state
  const [watchingRequestId, setWatchingRequestId] = useState("");
  const [watchSeconds, setWatchSeconds] = useState(0);
  const [reviewDrafts, setReviewDrafts] = useState({});
  const [scoreDrafts, setScoreDrafts] = useState({});
  const [keepDrafts, setKeepDrafts] = useState({});
  const [tsNoteDrafts, setTsNoteDrafts] = useState({});
  const [tsListDrafts, setTsListDrafts] = useState({});
  const [submittingReviewId, setSubmittingReviewId] = useState("");

  // Report modal state (replaces window.prompt)
  const [reportTarget, setReportTarget] = useState(null);
  const [reportReason, setReportReason] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  const flash = useCallback((type, text) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setMsg({ type, text });
    if (text) {
      toastTimerRef.current = setTimeout(() => {
        setMsg({ type: "", text: "" });
        toastTimerRef.current = null;
      }, 6500);
    }
  }, []);

  const copyShareUrl = useCallback(
    async (url, label = "Share link") => {
      if (typeof navigator === "undefined" || !navigator.clipboard) {
        flash("error", "Clipboard unavailable in this browser.");
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        flash("ok", `${label} copied to clipboard.`);
      } catch {
        flash("error", "Could not copy link.");
      }
    },
    [flash],
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { credentials: "include" });
      if (!res.ok) {
        setSessionUser(null);
        return null;
      }
      const data = await res.json();
      setSessionUser(data.user || null);
      return data.user || null;
    } catch {
      setSessionUser(null);
      return null;
    }
  }, []);

  // IMPORTANT: Never call loadSession() inside refreshLists() — breaks the infinite loop!
  const refreshLists = useCallback(async () => {
    try {
      const [vRes, mineRes, openRes, tplRes, profRes, abRes] = await Promise.all([
        fetch("/api/videos", { credentials: "include" }),
        fetch("/api/review-requests?scope=mine", { credentials: "include" }),
        fetch("/api/review-requests?scope=open", { credentials: "include" }),
        fetch("/api/review-templates", { credentials: "include" }),
        fetch("/api/reviewer-profile", { credentials: "include" }),
        fetch("/api/ab-campaigns", { credentials: "include" }),
      ]);
      if (vRes.ok) setVideos((await vRes.json()).videos || []);
      if (mineRes.ok) setMyRequests((await mineRes.json()).requests || []);
      if (openRes.ok) setOpenRequests((await openRes.json()).requests || []);
      if (tplRes.ok) setTemplates((await tplRes.json()).templates || []);
      if (profRes.ok) setReviewerProfile((await profRes.json()).profile || null);
      if (abRes.ok) setAbCampaigns((await abRes.json()).campaigns || []);
    } catch {
      // ignore transient network errors
    }
  }, []);

  // Load initial server session once on mount
  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      await loadSession();
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadSession]);

  // Fetch workspace data whenever authenticated user ID becomes available
  const sessionUserId = sessionUser?.id || "";
  useEffect(() => {
    if (!sessionUserId) return;
    void refreshLists();
  }, [sessionUserId, refreshLists]);

  // Automatically sync Privy login -> RMV server session (eliminates manual "Create server session" click)
  const privyUserId = privy.user?.id || "";
  useEffect(() => {
    if (loading || sessionUserId) return;
    if (!privy.ready || !privy.authenticated || !privyUserId) return;
    if (autoSyncTriedRef.current === privyUserId) return;
    autoSyncTriedRef.current = privyUserId;

    let cancelled = false;
    setSyncingSession(true);
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        if (!cancelled) {
          await loadSession();
          flash("ok", "Signed in and ready.");
        }
      } catch (e) {
        if (!cancelled) {
          flash("error", e?.message || "Could not connect server session.");
        }
      } finally {
        if (!cancelled) setSyncingSession(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    loading,
    sessionUserId,
    privy.ready,
    privy.authenticated,
    privyUserId,
    privy,
    solanaWallets,
    loadSession,
    flash,
  ]);

  async function handleSignIn() {
    flash("", "");
    try {
      if (privy.authenticated && privy.user?.id) {
        autoSyncTriedRef.current = "";
        setSyncingSession(true);
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: privy.user.id,
          email: privy.user.email?.address || privy.user.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user.wallet?.address || "",
          accessToken,
        });
        await loadSession();
        flash("ok", "Connected.");
        setSyncingSession(false);
        return;
      }
      await privy.login();
    } catch (e) {
      setSyncingSession(false);
      flash("error", e?.message || "Sign-in cancelled or failed.");
    }
  }

  async function handleLogout() {
    clearWebDelegatedSession();
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      await privy.logout?.();
    } catch {
      // continue clearing local state
    }
    autoSyncTriedRef.current = "";
    setSessionUser(null);
    setVideos([]);
    setMyRequests([]);
    setOpenRequests([]);
    setTemplates([]);
    setReviewerProfile(null);
    setAbCampaigns([]);
    setExpandedRequestId("");
    setExpandedReviews([]);
    setSummaryData(null);
    setReadinessData(null);
    setAbInsight(null);
    setWatchingRequestId("");
    flash("ok", "Signed out.");
  }

  async function handleUpload(e) {
    e.preventDefault();
    if (!title.trim()) {
      flash("error", "Enter a video title.");
      return;
    }
    if (!file) {
      flash("error", "Choose a video file (.mp4, .webm, .mov, or .mkv).");
      return;
    }
    setUploading(true);
    flash("", "");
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

      let blobUrl = "";
      if (signJson.provider === "vercel-blob" && signJson.clientToken) {
        setUploadPct(1);
        flash("ok", "Uploading video file…");
        const uploaded = await put(signJson.storageKey, file, {
          access: "public",
          token: signJson.clientToken,
          onUploadProgress: (evt) => {
            if (evt?.percentage != null) {
              setUploadPct(Math.min(100, Math.round(evt.percentage)));
            }
          },
        });
        blobUrl = uploaded.url;
        setUploadPct(100);
      } else {
        throw new Error(signJson.note || "Video storage is not configured in this environment.");
      }

      // Single server call saves video + registers with Panorama once (no duplicate registration)
      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          storageKey: signJson.storageKey,
          blobUrl,
          title: title.trim(),
          description: description.trim(),
          filename: file.name,
          mimeType: file.type || "video/mp4",
        }),
      });
      const vJson = await vRes.json().catch(() => ({}));
      if (!vRes.ok) {
        throw new Error(vJson.error || "Failed to save video metadata");
      }

      setTitle("");
      setDescription("");
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      if (vJson.video?.id) {
        setReqVideoId(vJson.video.id);
      }
      await refreshLists();
      flash("ok", "Video uploaded! You can now publish a review request.");
    } catch (err) {
      flash("error", err?.message || "Upload failed");
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  }

  async function toggleVideoPublic(video) {
    setBusyAction(`pub:${video.id}`);
    try {
      const next = !(video.is_public || video.isPublic);
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ isPublic: next }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Update failed");
      await refreshLists();
      flash("ok", next ? "Video is now visible on Discover." : "Video set to private.");
    } catch (err) {
      flash("error", err?.message || "Could not update video visibility.");
    } finally {
      setBusyAction("");
    }
  }

  async function deleteVideo(video) {
    setBusyAction(`delvid:${video.id}`);
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Delete failed");
      if (reqVideoId === video.id) setReqVideoId("");
      setConfirmDeleteVideoId("");
      await refreshLists();
      flash("ok", `Deleted "${video.title}".`);
    } catch (err) {
      flash("error", err?.message || "Could not delete video.");
    } finally {
      setBusyAction("");
    }
  }

  async function handleCreateRequest(e) {
    e.preventDefault();
    if (!reqVideoId) {
      flash("error", "Select a video first.");
      return;
    }
    setCreatingReq(true);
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
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create request");
      setGoals("");
      await refreshLists();
      flash("ok", "Review request published.");
    } catch (err) {
      flash("error", err?.message || "Could not create review request.");
    } finally {
      setCreatingReq(false);
    }
  }

  async function updateRequestStatus(requestId, status) {
    setBusyAction(`status:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Status update failed");
      await refreshLists();
      flash("ok", `Request marked ${status}.`);
    } catch (err) {
      flash("error", err?.message || "Could not update request status.");
    } finally {
      setBusyAction("");
    }
  }

  async function deleteRequest(requestId) {
    setBusyAction(`delreq:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Delete failed");
      if (expandedRequestId === requestId) setExpandedRequestId("");
      await refreshLists();
      flash("ok", "Review request deleted.");
    } catch (err) {
      flash("error", err?.message || "Could not delete request.");
    } finally {
      setBusyAction("");
    }
  }

  async function handleCreateAb(e) {
    e.preventDefault();
    if (!abVideoA || !abVideoB || abVideoA === abVideoB) {
      flash("error", "Pick two different videos for Variant A and Variant B.");
      return;
    }
    setCreatingAb(true);
    try {
      const res = await fetch("/api/ab-campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: abTitle.trim() || "A/B video comparison",
          goals: abGoals.trim(),
          reviewerTarget: Number(abTarget) || 10,
          templateSlug,
          reviewMode: abMode,
          hookSeconds: Number(abHookSec) || 10,
          variants: [
            { videoId: abVideoA, label: "A" },
            { videoId: abVideoB, label: "B" },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create A/B campaign");
      setAbTitle("");
      setAbGoals("");
      await refreshLists();
      flash("ok", "A/B campaign launched with review requests for both cuts.");
    } catch (err) {
      flash("error", err?.message || "Could not create A/B campaign.");
    } finally {
      setCreatingAb(false);
    }
  }

  async function loadAbInsight(campaignId) {
    setLoadingAbId(campaignId);
    try {
      const res = await fetch(`/api/ab-campaigns/${encodeURIComponent(campaignId)}`, {
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not load comparison");
      setAbInsight(j);
    } catch (err) {
      flash("error", err?.message || "Could not load A/B comparison.");
    } finally {
      setLoadingAbId("");
    }
  }

  async function toggleReviews(requestId) {
    if (expandedRequestId === requestId) {
      setExpandedRequestId("");
      setExpandedReviews([]);
      setSummaryData(null);
      setReadinessData(null);
      return;
    }
    setExpandedRequestId(requestId);
    setSummaryData(null);
    setReadinessData(null);
    try {
      const [revRes, readyRes] = await Promise.all([
        fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
          credentials: "include",
        }),
        fetch(`/api/review-requests/${encodeURIComponent(requestId)}/readiness`, {
          credentials: "include",
        }),
      ]);
      if (revRes.ok) {
        setExpandedReviews((await revRes.json()).reviews || []);
      }
      if (readyRes.ok) {
        setReadinessData((await readyRes.json()).readiness || null);
      }
      // Best-effort protocol thread check (no blocking failure)
      void fetchReviewRequestThread(requestId).catch(() => {});
    } catch {
      flash("error", "Could not load reviews.");
    }
  }

  async function loadSummary(requestId) {
    setLoadingInsight(`sum:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/summary`, {
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not generate summary");
      setSummaryData({ requestId, ...j });
    } catch (err) {
      flash("error", err?.message || "Could not load summary.");
    } finally {
      setLoadingInsight("");
    }
  }

  async function postBounty(requestId) {
    const dollars = Number(bountyDrafts[requestId]?.dollars ?? 25);
    const pct = Number(bountyDrafts[requestId]?.pct ?? 20);
    const amountCents = Math.round(dollars * 100);
    if (!Number.isFinite(amountCents) || amountCents < 100) {
      flash("error", "Minimum bounty is $1.00.");
      return;
    }
    setBusyAction(`bounty:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ amountCents, minTopPercentile: pct }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create bounty");
      setBountyRefreshKey((k) => k + 1);
      await refreshLists();
      flash("ok", `Bounty of $${(amountCents / 100).toFixed(2)} created. Fund escrow below.`);
    } catch (err) {
      flash("error", err?.message || "Could not create bounty.");
    } finally {
      setBusyAction("");
    }
  }

  async function settleRequestBounty(requestId) {
    setBusyAction(`settle:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/settle`, {
        method: "POST",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not settle bounty");
      setBountyRefreshKey((k) => k + 1);
      await refreshLists();
      flash("ok", `Settled bounty to ${j.winnerCount} top reviewer(s).`);
    } catch (err) {
      flash("error", err?.message || "Settlement failed.");
    } finally {
      setBusyAction("");
    }
  }

  async function submitReview(requestId) {
    const body = (reviewDrafts[requestId] || "").trim();
    if (body.length < 10) {
      flash("error", "Write at least 10 characters of constructive feedback.");
      return;
    }
    const scores = { ...DEFAULT_SCORES, ...(scoreDrafts[requestId] || {}) };
    const keepWatching = keepDrafts[requestId] || "maybe";
    const timestamps = tsListDrafts[requestId] || [];

    setSubmittingReviewId(requestId);
    flash("", "");
    try {
      // 1. Save to RMV FIRST so validation/duplicate checks pass before publishing publicly
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ body, scores, keepWatching, timestamps }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(j.error || "Could not submit review");
      }

      // 2. Best-effort sign & publish to Comment Protocol, then link comment ID via PATCH
      const solWallet = solanaWallets[0];
      const evmWallet = evmWallets[0];
      const walletAddress = solWallet?.address || evmWallet?.address || "";
      const ownerId = privy.user?.id || "";
      let protocolLinked = false;
      if ((ownerId || walletAddress) && privy.authenticated && j.reviewId) {
        try {
          const getAccessToken = async () => (await privy.getAccessToken?.()) || null;
          const accessToken = (await getAccessToken()) || "";
          const posted = await postReviewRequestComment({
            requestId,
            walletAddress,
            body,
            accessToken,
            ownerId,
            getAccessToken,
            signMessage: async (message, addr) => {
              if (solWallet && solWallet.address === addr && typeof solWallet.signMessage === "function") {
                const bytes = await solWallet.signMessage(new TextEncoder().encode(message));
                return typeof bytes === "string" ? bytes : bs58.encode(bytes);
              }
              const { signature } = await signEvmMessage(
                { message },
                { address: addr, uiOptions: { showWalletUIs: false } },
              );
              return signature;
            },
          });
          if (posted?.id) {
            await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                reviewId: j.reviewId,
                protocolCommentId: posted.id,
                protocolCid: posted.cid || "",
              }),
            });
            protocolLinked = true;
          }
        } catch {
          // RMV review is already safely persisted
        }
      }

      setReviewDrafts((d) => ({ ...d, [requestId]: "" }));
      setTsListDrafts((d) => ({ ...d, [requestId]: [] }));
      setTsNoteDrafts((d) => ({ ...d, [requestId]: "" }));
      setWatchingRequestId("");
      await refreshLists();
      flash(
        "ok",
        protocolLinked
          ? `Review submitted & signed on Comment Protocol (${j.reviewCount} total).`
          : `Review submitted (${j.reviewCount} total).`,
      );
    } catch (err) {
      flash("error", err?.message || "Could not submit review.");
    } finally {
      setSubmittingReviewId("");
    }
  }

  async function handleSubmitReport(e) {
    e.preventDefault();
    if (!reportTarget || reportReason.trim().length < 3) {
      flash("error", "Enter a brief reason (at least 3 characters).");
      return;
    }
    setSubmittingReport(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          targetType: reportTarget.targetType,
          targetId: reportTarget.targetId,
          reason: reportReason.trim(),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not submit report");
      setReportTarget(null);
      setReportReason("");
      flash("ok", "Report submitted to moderation.");
    } catch (err) {
      flash("error", err?.message || "Report failed.");
    } finally {
      setSubmittingReport(false);
    }
  }

  const selectedTemplate = templates.find((t) => t.slug === templateSlug);
  const unreviewedCount = openRequests.filter((r) => !r.already_reviewed).length;

  const openAddNewVideo = useCallback(() => {
    setActiveTab("publish");
    setWizardResetKey((k) => k + 1);
    if (typeof window !== "undefined") {
      window.setTimeout(() => {
        const el = document.getElementById("add-new-video-wizard");
        el?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 30);
    }
  }, []);

  return (
    <div className="dashboard">
      <SiteHeader sessionUser={sessionUser} onSignOut={handleLogout} />

      <div className="callout-add-video">
        <div>
          <p className="eyebrow" style={{ marginBottom: "0.2rem" }}>
            1. upload video · 2. set ETH / Solana USDC bounty (3.5% fee) · 3. publish link
          </p>
          <h1 style={{ marginBottom: "0.2rem", fontSize: "clamp(1.45rem, 3vw, 2.05rem)" }}>
            Creator Studio
          </h1>
          {sessionUser ? (
            <p className="muted" style={{ margin: 0 }}>
              Signed in{sessionUser.email ? ` as ${sessionUser.email}` : ""} ·{" "}
              {videos.length} videos · {myRequests.length} links · {unreviewedCount} open to review
            </p>
          ) : (
            <p className="muted" style={{ margin: 0 }}>
              Sign in with one click to upload your video, set USDC commenter bounty terms, and get a shareable link.
            </p>
          )}
        </div>
        {sessionUser ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
            <Link href="/?view=mine" className="btn btn-secondary btn-sm">
              My Links{videos.length > 0 ? ` (${videos.length})` : ""}
            </Link>
            <Link href="/profile" className="btn btn-secondary btn-sm">
              Profile &amp; DMs
            </Link>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
              Sign out
            </button>
            <button type="button" className="btn btn-cta-xl" onClick={openAddNewVideo}>
              + Add New Video
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-cta-xl"
            disabled={!privy.ready || loading || syncingSession}
            onClick={handleSignIn}
          >
            + Sign in &amp; Add New Video
          </button>
        )}
      </div>

      {msg.text ? (
        <div
          className={`msg ${msg.type} toast-bar`}
          role={msg.type === "error" ? "alert" : "status"}
        >
          {msg.text}
        </div>
      ) : null}

      {loading || syncingSession ? (
        <section className="panel">
          <p className="muted">{syncingSession ? "Connecting your account…" : "Loading studio…"}</p>
        </section>
      ) : !sessionUser ? (
        <section className="panel">
          <h2>Sign in to get started</h2>
          <p className="muted">
            Connect with email, social login, or wallet via Privy. Your workspace session syncs automatically.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!privy.ready}
            onClick={handleSignIn}
          >
            {privy.authenticated ? "Finish connecting session" : "Sign in with Privy"}
          </button>
          <div style={{ marginTop: "1rem" }}>
            <ProtocolShowcase compact />
          </div>
        </section>
      ) : (
        <>
          <div className="tabs" role="tablist" aria-label="Studio sections">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className={activeTab === tab.id ? "tab-btn tab-btn--active" : "tab-btn"}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
                {tab.id === "queue" && unreviewedCount > 0 ? ` (${unreviewedCount})` : ""}
              </button>
            ))}
          </div>

          {/* TAB 0: 3-STEP PUBLISH VIDEO LINK WIZARD */}
          {activeTab === "publish" ? (
            <div id="add-new-video-wizard">
              <CreateVideoLinkWizard
                key={wizardResetKey}
                videos={videos}
                onPublished={() => void refreshLists()}
                flash={flash}
              />
            </div>
          ) : null}

          {/* TAB 1: MY VIDEOS */}
          {activeTab === "videos" ? (
            <div style={{ display: "grid", gap: "1rem" }}>
              <section className="panel" style={{ marginBottom: 0 }}>
                <h2>Upload a video cut</h2>
                <form onSubmit={handleUpload}>
                  <div className="field">
                    <label htmlFor="vid-title">Title</label>
                    <input
                      id="vid-title"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Q4 Product Launch Ad — Cut A"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="vid-desc">Description / context (optional)</label>
                    <textarea
                      id="vid-desc"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Target platform, target audience, what changed in this cut…"
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="vid-file">Video file (.mp4, .webm, .mov, .mkv)</label>
                    <input
                      ref={fileInputRef}
                      id="vid-file"
                      type="file"
                      accept="video/mp4,video/webm,video/quicktime,.mkv"
                      onChange={(e) => setFile(e.target.files?.[0] || null)}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={uploading}>
                    {uploading
                      ? uploadPct > 0
                        ? `Uploading (${uploadPct}%)…`
                        : "Uploading…"
                      : "Upload video"}
                  </button>
                  {uploading && uploadPct > 0 ? (
                    <div
                      role="progressbar"
                      aria-valuenow={uploadPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      style={{
                        marginTop: "0.5rem",
                        height: 8,
                        borderRadius: 999,
                        background: "rgba(112, 155, 180, 0.25)",
                        overflow: "hidden",
                        maxWidth: 320,
                      }}
                    >
                      <div
                        style={{
                          width: `${uploadPct}%`,
                          height: "100%",
                          background: "#1b6d96",
                          transition: "width 0.15s ease",
                        }}
                      />
                    </div>
                  ) : null}
                </form>
              </section>

              <section className="panel" style={{ marginBottom: 0 }}>
                <h2>My uploaded videos ({videos.length})</h2>
                {videos.length === 0 ? (
                  <p className="muted">Upload your first video above to start collecting feedback.</p>
                ) : (
                  videos.map((v) => {
                    const isPublic = Boolean(v.is_public || v.isPublic);
                    const blobUrl = v.blob_url || v.blobUrl || "";
                    const panId = pickPanoramaPlaybackId(v);
                    const showingPreview = previewVideoId === v.id;
                    const videoShareUrl = videoThreadTarget(v.id).id;
                    return (
                      <div key={v.id} className="item-card">
                        <div className="item-card__head">
                          <div>
                            <strong>{v.title}</strong>{" "}
                            <span className={isPublic ? "badge badge--ok" : "badge badge--muted"}>
                              {isPublic ? "Public on Discover" : "Private"}
                            </span>
                            {v.description ? (
                              <p className="muted" style={{ margin: "0.25rem 0 0" }}>
                                {v.description}
                              </p>
                            ) : null}
                          </div>
                          <div className="cta-row">
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() => setPreviewVideoId(showingPreview ? "" : v.id)}
                            >
                              {showingPreview ? "Hide preview" : "Preview"}
                            </button>
                            <Link
                              href={`/videos/${encodeURIComponent(v.id)}`}
                              className="btn btn-sm btn-secondary"
                            >
                              Video link
                            </Link>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() =>
                                copyShareUrl(
                                  videoShareUrl,
                                  isPublic
                                    ? "Public video link (with embedded comments)"
                                    : "Video link (publish to Discover so others can open it)",
                                )
                              }
                            >
                              Copy share link
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => {
                                setReqVideoId(v.id);
                                setActiveTab("requests");
                              }}
                            >
                              Request reviews
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              disabled={busyAction === `pub:${v.id}`}
                              onClick={() => toggleVideoPublic(v)}
                            >
                              {isPublic ? "Make private" : "Publish to Discover"}
                            </button>
                            {confirmDeleteVideoId === v.id ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-danger"
                                  disabled={busyAction === `delvid:${v.id}`}
                                  onClick={() => deleteVideo(v)}
                                >
                                  {busyAction === `delvid:${v.id}` ? "Deleting…" : "Confirm delete"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-secondary"
                                  disabled={busyAction === `delvid:${v.id}`}
                                  onClick={() => setConfirmDeleteVideoId("")}
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-sm btn-danger"
                                disabled={busyAction === `delvid:${v.id}`}
                                onClick={() => setConfirmDeleteVideoId(v.id)}
                              >
                                Delete video
                              </button>
                            )}
                          </div>
                        </div>
                        {showingPreview ? (
                          <>
                            <PanoramaCreatorVideo
                              compact
                              panoramaVideoId={panId}
                              rmvVideoId={v.id}
                              fallbackBlobUrl={blobUrl}
                              title={v.title}
                            />
                            <CommentProtocolEmbed
                              targetUrl={videoShareUrl}
                              shareUrl={videoShareUrl}
                              compact
                              minHeight={380}
                              title={`Comment Protocol discussion for ${v.title}`}
                            />
                          </>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </section>
            </div>
          ) : null}

          {/* TAB 2: MY REQUESTS & A/B TESTS */}
          {activeTab === "requests" ? (
            <div style={{ display: "grid", gap: "1rem" }}>
              <div className="grid-2">
                <section className="panel" style={{ marginBottom: 0 }}>
                  <h2>Publish a review request</h2>
                  <form onSubmit={handleCreateRequest}>
                    <div className="field">
                      <label htmlFor="req-video">Video</label>
                      <select
                        id="req-video"
                        value={reqVideoId}
                        onChange={(e) => setReqVideoId(e.target.value)}
                      >
                        <option value="">Choose uploaded video…</option>
                        {videos.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="req-tpl">Rubric template</label>
                      <select
                        id="req-tpl"
                        value={templateSlug}
                        onChange={(e) => setTemplateSlug(e.target.value)}
                      >
                        {(templates.length ? templates : [{ slug: "general", name: "General creative" }]).map(
                          (t) => (
                            <option key={t.slug} value={t.slug}>
                              {t.name}
                            </option>
                          ),
                        )}
                      </select>
                      {selectedTemplate?.dropoff_prompt ? (
                        <span className="muted">Prompt: {selectedTemplate.dropoff_prompt}</span>
                      ) : null}
                    </div>
                    <div className="field">
                      <label>Review mode</label>
                      <div className="radio-row">
                        <label className="radio-option">
                          <input
                            type="radio"
                            name="reqMode"
                            checked={reviewMode === "full"}
                            onChange={() => setReviewMode("full")}
                          />
                          Full video
                        </label>
                        <label className="radio-option">
                          <input
                            type="radio"
                            name="reqMode"
                            checked={reviewMode === "hook"}
                            onChange={() => setReviewMode("hook")}
                          />
                          Hook only
                        </label>
                      </div>
                    </div>
                    {reviewMode === "hook" ? (
                      <div className="field">
                        <label htmlFor="req-hook-sec">Hook window (seconds)</label>
                        <input
                          id="req-hook-sec"
                          type="number"
                          min={3}
                          max={120}
                          value={hookSeconds}
                          onChange={(e) => setHookSeconds(Number(e.target.value))}
                        />
                      </div>
                    ) : null}
                    <div className="field">
                      <label htmlFor="req-target">Target reviewer count</label>
                      <input
                        id="req-target"
                        type="number"
                        min={1}
                        max={500}
                        value={reviewerTarget}
                        onChange={(e) => setReviewerTarget(Number(e.target.value))}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="req-goals">Feedback goals</label>
                      <textarea
                        id="req-goals"
                        value={goals}
                        onChange={(e) => setGoals(e.target.value)}
                        placeholder="What specific questions should reviewers answer?"
                      />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={creatingReq}>
                      {creatingReq ? "Publishing…" : "Publish request"}
                    </button>
                  </form>
                </section>

                <section className="panel" style={{ marginBottom: 0 }}>
                  <h2>Launch an A/B video test</h2>
                  <form onSubmit={handleCreateAb}>
                    <div className="field">
                      <label htmlFor="ab-title">Campaign name</label>
                      <input
                        id="ab-title"
                        value={abTitle}
                        onChange={(e) => setAbTitle(e.target.value)}
                        placeholder="e.g. Hook A vs Hook B"
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="ab-a">Variant A video</label>
                      <select id="ab-a" value={abVideoA} onChange={(e) => setAbVideoA(e.target.value)}>
                        <option value="">Choose video A…</option>
                        {videos.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="ab-b">Variant B video</label>
                      <select id="ab-b" value={abVideoB} onChange={(e) => setAbVideoB(e.target.value)}>
                        <option value="">Choose video B…</option>
                        {videos.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.title}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label>Test mode</label>
                      <div className="radio-row">
                        <label className="radio-option">
                          <input
                            type="radio"
                            name="abMode"
                            checked={abMode === "full"}
                            onChange={() => setAbMode("full")}
                          />
                          Full cut
                        </label>
                        <label className="radio-option">
                          <input
                            type="radio"
                            name="abMode"
                            checked={abMode === "hook"}
                            onChange={() => setAbMode("hook")}
                          />
                          Hook only ({abHookSec}s)
                        </label>
                      </div>
                    </div>
                    {abMode === "hook" ? (
                      <div className="field">
                        <label htmlFor="ab-hook-sec">Hook seconds</label>
                        <input
                          id="ab-hook-sec"
                          type="number"
                          min={3}
                          max={120}
                          value={abHookSec}
                          onChange={(e) => setAbHookSec(Number(e.target.value))}
                        />
                      </div>
                    ) : null}
                    <div className="field">
                      <label htmlFor="ab-target">Reviewers per variant</label>
                      <input
                        id="ab-target"
                        type="number"
                        min={1}
                        max={500}
                        value={abTarget}
                        onChange={(e) => setAbTarget(Number(e.target.value))}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="ab-goals">Comparison brief</label>
                      <textarea
                        id="ab-goals"
                        value={abGoals}
                        onChange={(e) => setAbGoals(e.target.value)}
                        placeholder="What are you testing between Cut A and Cut B?"
                      />
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={creatingAb}>
                      {creatingAb ? "Launching…" : "Launch A/B test"}
                    </button>
                  </form>
                </section>
              </div>

              {abCampaigns.length > 0 ? (
                <section className="panel" style={{ marginBottom: 0 }}>
                  <h2>My A/B campaigns ({abCampaigns.length})</h2>
                  {abCampaigns.map((c) => (
                    <div key={c.id} className="item-card">
                      <div className="item-card__head">
                        <div>
                          <strong>{c.title}</strong>
                          <p className="muted" style={{ margin: "0.2rem 0 0" }}>
                            {(c.variants || []).map((v) => `${v.label}: ${v.video_title || v.video_id}`).join(" vs ")}
                          </p>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm btn-secondary"
                          disabled={loadingAbId === c.id}
                          onClick={() => loadAbInsight(c.id)}
                        >
                          {loadingAbId === c.id ? "Loading…" : "Compare results"}
                        </button>
                      </div>
                      {abInsight?.campaign?.id === c.id ? (
                        <div className="summary-grid">
                          {(abInsight.variants || []).map((v) => {
                            const isWinner = abInsight.suggestedWinner?.label === v.label;
                            return (
                              <div key={v.id} className="summary-box">
                                <div className="item-card__head" style={{ marginBottom: 4 }}>
                                  <strong>Variant {v.label}</strong>
                                  {isWinner ? <span className="badge badge--ok">Leading</span> : null}
                                </div>
                                <p className="muted" style={{ margin: 0 }}>
                                  Avg score: <strong>{v.avgComposite ?? "—"}</strong> / 5 · {v.reviewCount} reviews
                                </p>
                                <p className="muted" style={{ margin: "0.2rem 0 0" }}>
                                  Keep watching: {v.keepWatching?.yes ?? 0} yes · {v.keepWatching?.maybe ?? 0} maybe ·{" "}
                                  {v.keepWatching?.no ?? 0} no
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </section>
              ) : null}

              <section className="panel" style={{ marginBottom: 0 }}>
                <h2>My review requests ({myRequests.length})</h2>
                {myRequests.length === 0 ? (
                  <p className="muted">No review requests yet. Publish one above.</p>
                ) : (
                  myRequests.map((r) => {
                    const isExpanded = expandedRequestId === r.id;
                    const draft = bountyDrafts[r.id] || { dollars: 25, pct: 20 };
                    const isOpen = r.status === "open";
                    return (
                      <div key={r.id} className="item-card">
                        <div className="item-card__head">
                          <div>
                            <strong>{r.video_title || r.video_id}</strong>{" "}
                            <span className={isOpen ? "badge badge--ok" : "badge badge--muted"}>
                              {r.status}
                            </span>{" "}
                            <span className="badge">
                              {r.review_mode === "hook" ? `Hook ${r.hook_seconds}s` : "Full video"}
                            </span>{" "}
                            <span className="badge">
                              {r.review_count ?? 0} / {r.reviewer_target ?? 10} reviews
                            </span>
                            {r.bounty_amount_cents ? (
                              <>
                                {" "}
                                <span className="badge badge--warn">
                                  Bounty ${(Number(r.bounty_amount_cents) / 100).toFixed(2)} ({r.bounty_status})
                                </span>
                              </>
                            ) : null}
                            {r.goals ? (
                              <p className="muted" style={{ margin: "0.3rem 0 0" }}>
                                {r.goals}
                              </p>
                            ) : null}
                          </div>
                          <div className="cta-row">
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              onClick={() => toggleReviews(r.id)}
                            >
                              {isExpanded ? "Hide details" : "Reviews & Bounties"}
                            </button>
                            <Link
                              href={`/review-requests/${encodeURIComponent(r.id)}`}
                              className="btn btn-sm btn-secondary"
                            >
                              Public link
                            </Link>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              onClick={() =>
                                copyShareUrl(
                                  reviewRequestThreadTarget(r.id).id,
                                  "Review share link (with embedded comments)",
                                )
                              }
                            >
                              Copy link
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-secondary"
                              disabled={busyAction === `status:${r.id}`}
                              onClick={() => updateRequestStatus(r.id, isOpen ? "closed" : "open")}
                            >
                              {isOpen ? "Close" : "Reopen"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              disabled={busyAction === `delreq:${r.id}`}
                              onClick={() => deleteRequest(r.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>

                        {isExpanded ? (
                          <div style={{ marginTop: "0.85rem", paddingTop: "0.85rem", borderTop: "1px dashed rgba(112,155,180,0.3)" }}>
                            {/* Readiness + AI Summary + CSV */}
                            <div className="cta-row" style={{ marginBottom: "0.75rem" }}>
                              {readinessData ? (
                                <span className="badge badge--ok">
                                  Readiness:{" "}
                                  {readinessData.score !== null ? `${readinessData.score}/100` : "Needs scored reviews"}{" "}
                                  ({readinessData.label})
                                </span>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                disabled={loadingInsight === `sum:${r.id}` || expandedReviews.length === 0}
                                onClick={() => loadSummary(r.id)}
                              >
                                {loadingInsight === `sum:${r.id}` ? "Summarizing…" : "AI Summary"}
                              </button>
                              {expandedReviews.length > 0 ? (
                                <a
                                  className="btn btn-sm btn-secondary"
                                  href={`/api/review-requests/${encodeURIComponent(r.id)}/export/premiere`}
                                >
                                  Export Premiere CSV
                                </a>
                              ) : null}
                            </div>

                            {readinessData?.recommendation ? (
                              <p className="muted" style={{ marginTop: 0 }}>
                                {readinessData.recommendation}
                              </p>
                            ) : null}

                            {summaryData?.requestId === r.id && summaryData.summary ? (
                              <div className="summary-grid" style={{ marginBottom: "0.85rem" }}>
                                <div className="summary-box">
                                  <strong>Top strengths</strong>
                                  {summaryData.summary.topStrengths?.length ? (
                                    <ul>
                                      {summaryData.summary.topStrengths.map((item, idx) => (
                                        <li key={idx}>{item}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="muted">None highlighted yet.</p>
                                  )}
                                </div>
                                <div className="summary-box">
                                  <strong>Top issues</strong>
                                  {summaryData.summary.topIssues?.length ? (
                                    <ul>
                                      {summaryData.summary.topIssues.map((item, idx) => (
                                        <li key={idx}>{item}</li>
                                      ))}
                                    </ul>
                                  ) : (
                                    <p className="muted">No critical issues flagged.</p>
                                  )}
                                </div>
                                <div className="summary-box">
                                  <strong>Suggested edits</strong>
                                  <ul>
                                    {(summaryData.summary.suggestedEdits || []).map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            ) : null}

                            {/* Bounty & Solana Escrow */}
                            <div className="summary-box" style={{ marginBottom: "0.85rem" }}>
                              <strong>Solana reviewer bounty</strong>
                              <div className="grid-2" style={{ marginTop: "0.45rem" }}>
                                <div className="field" style={{ marginBottom: 0 }}>
                                  <label htmlFor={`bty-usd-${r.id}`}>Bounty pool (USD)</label>
                                  <input
                                    id={`bty-usd-${r.id}`}
                                    type="number"
                                    min={1}
                                    step={1}
                                    value={draft.dollars}
                                    onChange={(e) =>
                                      setBountyDrafts((d) => ({
                                        ...d,
                                        [r.id]: { ...draft, dollars: Number(e.target.value) },
                                      }))
                                    }
                                  />
                                </div>
                                <div className="field" style={{ marginBottom: 0 }}>
                                  <label htmlFor={`bty-pct-${r.id}`}>Top reviewer % rewarded</label>
                                  <input
                                    id={`bty-pct-${r.id}`}
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={draft.pct}
                                    onChange={(e) =>
                                      setBountyDrafts((d) => ({
                                        ...d,
                                        [r.id]: { ...draft, pct: Number(e.target.value) },
                                      }))
                                    }
                                  />
                                </div>
                              </div>
                              <div className="cta-row" style={{ marginTop: "0.55rem" }}>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-secondary"
                                  disabled={busyAction === `bounty:${r.id}`}
                                  onClick={() => postBounty(r.id)}
                                >
                                  {busyAction === `bounty:${r.id}` ? "Saving…" : "Set bounty"}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-primary"
                                  disabled={busyAction === `settle:${r.id}` || expandedReviews.length === 0}
                                  onClick={() => settleRequestBounty(r.id)}
                                >
                                  {busyAction === `settle:${r.id}` ? "Settling…" : "Settle bounty to winners"}
                                </button>
                              </div>
                              <SolanaFundButton
                                requestId={r.id}
                                refreshKey={bountyRefreshKey}
                                onFunded={() => void refreshLists()}
                                flash={flash}
                              />
                            </div>

                            {/* Reviews list */}
                            <h3 style={{ fontSize: "0.95rem" }}>
                              Structured reviews ({expandedReviews.length})
                            </h3>
                            {expandedReviews.length === 0 ? (
                              <p className="muted">No reviews submitted yet.</p>
                            ) : (
                              expandedReviews.map((rev) => (
                                <div key={rev.id} className="item-card" style={{ background: "#fff" }}>
                                  <div className="item-card__head">
                                    <span className="muted">
                                      <strong>{rev.reviewer_handle || "reviewer"}</strong>
                                      {rev.keep_watching ? ` · Keep watching: ${rev.keep_watching}` : ""}
                                    </span>
                                    <span className="muted">
                                      {rev.created_at ? new Date(rev.created_at).toLocaleDateString() : ""}
                                    </span>
                                  </div>
                                  {rev.scores ? (
                                    <div className="score-pills">
                                      {SCORE_DIMS.map((d) =>
                                        rev.scores[d.key] ? (
                                          <span key={d.key} className="badge">
                                            {d.key}: {rev.scores[d.key]}/5
                                          </span>
                                        ) : null,
                                      )}
                                    </div>
                                  ) : null}
                                  <p style={{ margin: "0.35rem 0 0", whiteSpace: "pre-wrap" }}>{rev.body}</p>
                                  {Array.isArray(rev.timestamps) && rev.timestamps.length > 0 ? (
                                    <div className="score-pills" style={{ marginTop: "0.45rem" }}>
                                      {rev.timestamps.map((t, ti) => {
                                        const mm = Math.floor((t.seconds || 0) / 60);
                                        const ss = String((t.seconds || 0) % 60).padStart(2, "0");
                                        return (
                                          <span key={ti} className="badge badge--warn">
                                            {mm}:{ss} — {t.note}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  ) : null}
                                </div>
                              ))
                            )}

                            <details style={{ marginTop: "0.75rem" }}>
                              <summary>Comment Protocol discussion thread</summary>
                              <div style={{ marginTop: "0.5rem" }}>
                                <ProtocolThread
                                  requestId={r.id}
                                  reviews={expandedReviews}
                                  allowInteract
                                  onProofSynced={() => void toggleReviews(r.id)}
                                />
                              </div>
                            </details>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </section>
            </div>
          ) : null}

          {/* TAB 3: REVIEW QUEUE */}
          {activeTab === "queue" ? (
            <section className="panel" style={{ marginBottom: 0 }}>
              <h2>Open review queue</h2>
              <p className="muted">
                Watch creator cuts and leave structured scores + honest notes to build credibility and earn bounties.
              </p>
              {openRequests.length === 0 ? (
                <p className="muted">No open review requests from other creators right now.</p>
              ) : (
                openRequests.map((r) => {
                  const watching = watchingRequestId === r.id;
                  const panId = pickPanoramaPlaybackId(r);
                  const rmvVidId = pickRmvVideoIdForPlayback(r);
                  const blobUrl = r.video_blob_url || r.videoBlobUrl || "";
                  const scores = { ...DEFAULT_SCORES, ...(scoreDrafts[r.id] || {}) };
                  const keep = keepDrafts[r.id] || "maybe";
                  const alreadyReviewed = Boolean(r.already_reviewed);

                  return (
                    <div key={r.id} className="item-card">
                      <div className="item-card__head">
                        <div>
                          <strong>{r.video_title || r.video_id}</strong>{" "}
                          <span className="badge">
                            {r.review_mode === "hook" ? `Hook clip (${r.hook_seconds}s)` : "Full video"}
                          </span>{" "}
                          <span className="badge">
                            {r.review_count ?? 0} / {r.reviewer_target ?? 10} reviews
                          </span>
                          {r.bounty_amount_cents ? (
                            <>
                              {" "}
                              <span className="badge badge--warn">
                                Bounty ${(Number(r.bounty_amount_cents) / 100).toFixed(2)}
                              </span>
                            </>
                          ) : null}
                          {alreadyReviewed ? (
                            <>
                              {" "}
                              <span className="badge badge--ok">Reviewed</span>
                            </>
                          ) : null}
                          {r.goals ? (
                            <p className="muted" style={{ margin: "0.3rem 0 0" }}>
                              Goals: {r.goals}
                            </p>
                          ) : null}
                        </div>
                        <div className="cta-row">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => setWatchingRequestId(watching ? "" : r.id)}
                          >
                            {watching ? "Hide video" : "Watch video"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() =>
                              setReportTarget({
                                targetType: "review_request",
                                targetId: r.id,
                                label: r.video_title || r.id,
                              })
                            }
                          >
                            Report
                          </button>
                        </div>
                      </div>

                      {watching ? (
                        <>
                          <PanoramaCreatorVideo
                            compact
                            panoramaVideoId={panId}
                            rmvVideoId={rmvVidId}
                            fallbackBlobUrl={blobUrl}
                            title={r.video_title || "Video"}
                            reviewMode={r.review_mode || "full"}
                            hookSeconds={r.hook_seconds || 10}
                            onTimeChange={(sec) => setWatchSeconds(sec)}
                          />
                          {!alreadyReviewed ? (
                            <div className="cta-row" style={{ marginBottom: "0.65rem" }}>
                              <input
                                aria-label="Timestamp note"
                                value={tsNoteDrafts[r.id] || ""}
                                onChange={(e) =>
                                  setTsNoteDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                                }
                                placeholder={`Add note at ${Math.floor(watchSeconds / 60)}:${String(watchSeconds % 60).padStart(2, "0")}…`}
                                style={{
                                  flex: "1 1 200px",
                                  borderRadius: "0.75rem",
                                  border: "1px solid rgba(102,148,174,0.34)",
                                  padding: "0.45rem 0.65rem",
                                  fontFamily: "inherit",
                                }}
                              />
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                onClick={() => {
                                  const note = String(tsNoteDrafts[r.id] || "").trim();
                                  if (!note) return;
                                  setTsListDrafts((prev) => ({
                                    ...prev,
                                    [r.id]: [...(prev[r.id] || []), { seconds: watchSeconds, note }],
                                  }));
                                  setTsNoteDrafts((prev) => ({ ...prev, [r.id]: "" }));
                                }}
                              >
                                + Tag {Math.floor(watchSeconds / 60)}:{String(watchSeconds % 60).padStart(2, "0")}
                              </button>
                            </div>
                          ) : null}
                          {(tsListDrafts[r.id] || []).length > 0 ? (
                            <div className="score-pills" style={{ marginBottom: "0.65rem" }}>
                              {(tsListDrafts[r.id] || []).map((t, idx) => (
                                <span key={idx} className="badge badge--warn">
                                  {Math.floor(t.seconds / 60)}:{String(t.seconds % 60).padStart(2, "0")} — {t.note}{" "}
                                  <button
                                    type="button"
                                    aria-label="Remove timestamp"
                                    style={{
                                      border: 0,
                                      background: "transparent",
                                      cursor: "pointer",
                                      padding: "0 0 0 4px",
                                      fontWeight: 700,
                                    }}
                                    onClick={() =>
                                      setTsListDrafts((prev) => ({
                                        ...prev,
                                        [r.id]: (prev[r.id] || []).filter((_, i) => i !== idx),
                                      }))
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          ) : null}
                          <CommentProtocolEmbed
                            targetUrl={reviewRequestThreadTarget(r.id).id}
                            shareUrl={reviewRequestThreadTarget(r.id).id}
                            compact
                            minHeight={360}
                            title={`Comment Protocol discussion for ${r.video_title || r.video_id}`}
                          />
                        </>
                      ) : null}

                      {!alreadyReviewed ? (
                        <div style={{ marginTop: "0.75rem" }}>
                          <div className="slider-grid">
                            {SCORE_DIMS.map((d) => (
                              <div key={d.key} className="field" style={{ marginBottom: 0 }}>
                                <label htmlFor={`sc-${r.id}-${d.key}`}>
                                  {d.label}: <strong>{scores[d.key]}/5</strong>
                                </label>
                                <input
                                  id={`sc-${r.id}-${d.key}`}
                                  type="range"
                                  min={1}
                                  max={5}
                                  value={scores[d.key]}
                                  onChange={(e) =>
                                    setScoreDrafts((prev) => ({
                                      ...prev,
                                      [r.id]: { ...scores, [d.key]: Number(e.target.value) },
                                    }))
                                  }
                                />
                              </div>
                            ))}
                          </div>

                          <div className="field" style={{ maxWidth: 260 }}>
                            <label htmlFor={`kw-${r.id}`}>Would you keep watching?</label>
                            <select
                              id={`kw-${r.id}`}
                              value={keep}
                              onChange={(e) =>
                                setKeepDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                            >
                              <option value="yes">Yes — hooked</option>
                              <option value="maybe">Maybe — needs tightening</option>
                              <option value="no">No — I would drop off</option>
                            </select>
                          </div>

                          <div className="field">
                            <label htmlFor={`body-${r.id}`}>Detailed feedback</label>
                            <textarea
                              id={`body-${r.id}`}
                              rows={3}
                              value={reviewDrafts[r.id] || ""}
                              onChange={(e) =>
                                setReviewDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                              }
                              placeholder="What grabbed your attention, where did pacing drag, and what single edit would improve this cut most?"
                            />
                          </div>

                          <button
                            type="button"
                            className="btn btn-primary"
                            disabled={submittingReviewId === r.id}
                            onClick={() => submitReview(r.id)}
                          >
                            {submittingReviewId === r.id ? "Submitting…" : "Submit review"}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </section>
          ) : null}

          {/* TAB 4: THUMBNAIL TESTS */}
          {activeTab === "thumbnails" ? <ThumbnailTestsPanel flash={flash} /> : null}

          {/* TAB 5: PAYOUTS & PROFILE */}
          {activeTab === "payouts" ? (
            <PlatformPanel
              reviewerProfile={reviewerProfile}
              onRefresh={refreshLists}
              flash={flash}
            />
          ) : null}
        </>
      )}

      {/* Accessible Report Modal */}
      {reportTarget ? (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-modal-title"
        >
          <div className="modal-card">
            <h2 id="report-modal-title">Report content</h2>
            <p className="muted">Flagging: {reportTarget.label}</p>
            <form onSubmit={handleSubmitReport}>
              <div className="field">
                <label htmlFor="report-reason">Reason</label>
                <textarea
                  id="report-reason"
                  rows={3}
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe the policy issue (spam, copyright, unsafe content, etc.)…"
                />
              </div>
              <div className="cta-row">
                <button type="submit" className="btn btn-danger" disabled={submittingReport}>
                  {submittingReport ? "Submitting…" : "Submit report"}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setReportTarget(null);
                    setReportReason("");
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
