"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy, useSignMessage, useWallets } from "@privy-io/react-auth";
import {
  useSignMessage as useSolanaSignMessage,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import { clearWebDelegatedSession } from "@commentzrus/protocol-sdk/browser";
import { PlatformPanel } from "@/components/PlatformPanel";
import { ThumbnailTestsPanel } from "@/components/ThumbnailTestsPanel";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import { CreateVideoLinkWizard } from "@/components/CreateVideoLinkWizard";
import { SiteHeader } from "@/components/SiteHeader";
import { useSession } from "@/components/SessionContext";
import { TABS, createServerSession } from "@/components/dashboard/dashboardConstants";
import { MyVideosTab } from "@/components/dashboard/MyVideosTab";
import { RequestsAndAbTab } from "@/components/dashboard/RequestsAndAbTab";
import { ReviewQueueTab } from "@/components/dashboard/ReviewQueueTab";
import { ReportModal } from "@/components/dashboard/ReportModal";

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
  const { signMessage: signSolanaMessage } = useSolanaSignMessage();

  const [activeTab, setActiveTab] = useState("publish");
  const [wizardResetKey, setWizardResetKey] = useState(0);
  const {
    sessionUser,
    loading,
    refreshSession: loadSession,
    setSessionUser,
  } = useSession();
  const [syncingSession, setSyncingSession] = useState(false);
  const [msg, setMsg] = useState({ type: "", text: "" });
  const toastTimerRef = useRef(null);
  const autoSyncTriedRef = useRef("");
  const loadedTabGroupsRef = useRef(new Set());

  const [videos, setVideos] = useState([]);
  const [myRequests, setMyRequests] = useState([]);
  const [openRequests, setOpenRequests] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [reviewerProfile, setReviewerProfile] = useState(null);
  const [abCampaigns, setAbCampaigns] = useState([]);
  const [reqVideoId, setReqVideoId] = useState("");
  const [reportTarget, setReportTarget] = useState(null);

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

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  const loadVideosGroup = useCallback(async () => {
    const vRes = await fetch("/api/videos", { credentials: "include" });
    if (vRes.ok) setVideos((await vRes.json()).videos || []);
    loadedTabGroupsRef.current.add("videos");
  }, []);

  const loadRequestsGroup = useCallback(async () => {
    const [mineRes, tplRes, abRes] = await Promise.all([
      fetch("/api/review-requests?scope=mine", { credentials: "include" }),
      fetch("/api/review-templates", { credentials: "include" }),
      fetch("/api/ab-campaigns", { credentials: "include" }),
    ]);
    if (mineRes.ok) setMyRequests((await mineRes.json()).requests || []);
    if (tplRes.ok) setTemplates((await tplRes.json()).templates || []);
    if (abRes.ok) setAbCampaigns((await abRes.json()).campaigns || []);
    loadedTabGroupsRef.current.add("requests");
  }, []);

  const loadQueueGroup = useCallback(async () => {
    const [openRes, profRes] = await Promise.all([
      fetch("/api/review-requests?scope=open", { credentials: "include" }),
      fetch("/api/reviewer-profile", { credentials: "include" }),
    ]);
    if (openRes.ok) setOpenRequests((await openRes.json()).requests || []);
    if (profRes.ok) setReviewerProfile((await profRes.json()).profile || null);
    loadedTabGroupsRef.current.add("queue");
  }, []);

  // Lazy-load only the data group needed by the active tab (avoiding 6 parallel fetches on mount)
  const ensureTabLoaded = useCallback(
    async (tabId) => {
      try {
        if ((tabId === "publish" || tabId === "videos") && !loadedTabGroupsRef.current.has("videos")) {
          await loadVideosGroup();
        } else if (tabId === "requests") {
          const jobs = [];
          if (!loadedTabGroupsRef.current.has("videos")) jobs.push(loadVideosGroup());
          if (!loadedTabGroupsRef.current.has("requests")) jobs.push(loadRequestsGroup());
          if (jobs.length) await Promise.all(jobs);
        } else if (tabId === "queue" && !loadedTabGroupsRef.current.has("queue")) {
          await loadQueueGroup();
        }
      } catch {
        // ignore transient network errors
      }
    },
    [loadVideosGroup, loadRequestsGroup, loadQueueGroup],
  );

  // Refresh only already-visited tab groups after mutations (never call loadSession() here).
  const refreshLists = useCallback(async () => {
    try {
      const jobs = [];
      if (loadedTabGroupsRef.current.has("videos") || activeTab === "publish" || activeTab === "videos") {
        jobs.push(loadVideosGroup());
      }
      if (loadedTabGroupsRef.current.has("requests") || activeTab === "requests") {
        jobs.push(loadRequestsGroup());
      }
      if (loadedTabGroupsRef.current.has("queue") || activeTab === "queue") {
        jobs.push(loadQueueGroup());
      }
      if (jobs.length) await Promise.all(jobs);
    } catch {
      // ignore transient network errors
    }
  }, [activeTab, loadVideosGroup, loadRequestsGroup, loadQueueGroup]);

  const sessionUserId = sessionUser?.id || "";
  useEffect(() => {
    if (!sessionUserId) {
      loadedTabGroupsRef.current.clear();
      return;
    }
    void ensureTabLoaded(activeTab);
  }, [sessionUserId, activeTab, ensureTabLoaded]);

  // Automatically sync Privy login -> RMV server session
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
    setReqVideoId("");
    flash("ok", "Signed out.");
  }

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
      <SiteHeader sessionUser={sessionUser} />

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

          {activeTab === "videos" ? (
            <MyVideosTab
              videos={videos}
              onUploaded={(videoId) => setReqVideoId(videoId)}
              onRequestReviews={(videoId) => {
                setReqVideoId(videoId);
                setActiveTab("requests");
              }}
              onVideoDeleted={(videoId) => {
                if (reqVideoId === videoId) setReqVideoId("");
              }}
              refreshLists={refreshLists}
              copyShareUrl={copyShareUrl}
              flash={flash}
            />
          ) : null}

          {activeTab === "requests" ? (
            <RequestsAndAbTab
              videos={videos}
              templates={templates}
              myRequests={myRequests}
              abCampaigns={abCampaigns}
              reqVideoId={reqVideoId}
              setReqVideoId={setReqVideoId}
              refreshLists={refreshLists}
              copyShareUrl={copyShareUrl}
              flash={flash}
            />
          ) : null}

          {activeTab === "queue" ? (
            <ReviewQueueTab
              openRequests={openRequests}
              privy={privy}
              solanaWallets={solanaWallets}
              evmWallets={evmWallets}
              signEvmMessage={signEvmMessage}
              signSolanaMessage={signSolanaMessage}
              onReport={setReportTarget}
              refreshLists={refreshLists}
              flash={flash}
            />
          ) : null}

          {activeTab === "thumbnails" ? <ThumbnailTestsPanel flash={flash} /> : null}

          {activeTab === "payouts" ? (
            <PlatformPanel
              reviewerProfile={reviewerProfile}
              onRefresh={refreshLists}
              flash={flash}
            />
          ) : null}
        </>
      )}

      <ReportModal
        reportTarget={reportTarget}
        onClose={() => setReportTarget(null)}
        flash={flash}
      />
    </div>
  );
}
