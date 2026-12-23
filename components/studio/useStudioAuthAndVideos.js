"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearWebDelegatedSession } from "@commentzrus/protocol-sdk/browser";
import { createServerSession } from "@/components/studio/studioConstants";

export function useStudioAuthAndVideos({ hasPrivy, privy, solanaWallets, onVideoDeleted }) {
  const toastTimerRef = useRef(null);
  const autoSyncRef = useRef("");
  const signinPromptedRef = useRef(false);

  const [view, setView] = useState("post");
  const [toast, setToast] = useState({ type: "", text: "" });
  const [copiedKey, setCopiedKey] = useState("");
  const [sessionUser, setSessionUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [syncingAuth, setSyncingAuth] = useState(false);
  const [myVideos, setMyVideos] = useState([]);
  const [discoverVideos, setDiscoverVideos] = useState([]);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [activeWatchVideo, setActiveWatchVideo] = useState(null);
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState("");
  const [deletingVideoId, setDeletingVideoId] = useState("");

  const myVideoIdSet = useMemo(() => new Set(myVideos.map((v) => v.id)), [myVideos]);

  const flash = useCallback((type, text) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ type, text });
    if (text) {
      toastTimerRef.current = setTimeout(() => {
        setToast({ type: "", text: "" });
        toastTimerRef.current = null;
      }, 6000);
    }
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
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

  const refreshDiscover = useCallback(async () => {
    try {
      const res = await fetch("/api/discover/videos");
      if (res.ok) {
        const data = await res.json();
        setDiscoverVideos(data.videos || []);
      }
    } catch {
      // ignore transient errors
    } finally {
      setDiscoverLoading(false);
    }
  }, []);

  const refreshMyVideos = useCallback(async () => {
    try {
      const res = await fetch("/api/videos", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setMyVideos(data.videos || []);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleDeleteVideo = useCallback(
    async (video) => {
      if (!video?.id) return;
      setDeletingVideoId(video.id);
      try {
        const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
          method: "DELETE",
          credentials: "include",
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || "Could not delete video.");
        setConfirmDeleteVideoId("");
        setActiveWatchVideo((curr) => (curr?.id === video.id ? null : curr));
        onVideoDeleted?.(video.id);
        await Promise.all([refreshMyVideos(), refreshDiscover()]);
        flash("ok", `Deleted "${video.title || "video"}".`);
      } catch (err) {
        flash("error", err?.message || "Could not delete video.");
      } finally {
        setDeletingVideoId("");
      }
    },
    [refreshMyVideos, refreshDiscover, onVideoDeleted, flash],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      setSessionLoading(true);
      await Promise.all([loadSession(), refreshDiscover()]);
      if (active) setSessionLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadSession, refreshDiscover]);

  const sessionUserId = sessionUser?.id || "";
  useEffect(() => {
    if (!sessionUserId) return;
    void refreshMyVideos();
  }, [sessionUserId, refreshMyVideos]);

  // Silently sync Privy authentication -> RMV server session
  const privyUserId = privy?.user?.id || "";
  useEffect(() => {
    if (!hasPrivy || !privy || sessionLoading || sessionUserId) return;
    if (!privy.ready || !privy.authenticated || !privyUserId) return;
    if (autoSyncRef.current === privyUserId) return;
    autoSyncRef.current = privyUserId;

    let cancelled = false;
    setSyncingAuth(true);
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
          flash("ok", "Signed in — you can publish right away.");
        }
      } catch (e) {
        if (!cancelled) flash("error", e?.message || "Could not finish sign-in.");
      } finally {
        if (!cancelled) setSyncingAuth(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasPrivy, privy, sessionLoading, sessionUserId, privyUserId, solanaWallets, loadSession, flash]);

  const handleSignIn = useCallback(async () => {
    if (!hasPrivy || !privy) {
      flash("error", "Sign-in is not configured in this environment.");
      return;
    }
    try {
      if (privy.authenticated && privy.user?.id) {
        autoSyncRef.current = "";
        setSyncingAuth(true);
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: privy.user.id,
          email: privy.user.email?.address || privy.user.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user.wallet?.address || "",
          accessToken,
        });
        await loadSession();
        setSyncingAuth(false);
        flash("ok", "Signed in.");
        return;
      }
      await privy.login();
    } catch (e) {
      setSyncingAuth(false);
      flash("error", e?.message || "Sign-in cancelled.");
    }
  }, [hasPrivy, privy, solanaWallets, loadSession, flash]);

  const handleSignOut = useCallback(async () => {
    clearWebDelegatedSession();
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      await privy?.logout?.();
    } catch {
      // continue
    }
    autoSyncRef.current = "";
    setSessionUser(null);
    setMyVideos([]);
    flash("ok", "Signed out.");
  }, [privy, flash]);

  const copyText = useCallback(
    async (key, value, label = "Link") => {
      if (!value || typeof navigator === "undefined" || !navigator.clipboard) {
        flash("error", "Clipboard unavailable in this browser.");
        return;
      }
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        flash("ok", `${label} copied.`);
        window.setTimeout(() => {
          setCopiedKey((curr) => (curr === key ? "" : curr));
        }, 1800);
      } catch {
        flash("error", "Could not copy to clipboard.");
      }
    },
    [flash],
  );

  const openWatchVideo = useCallback((vid) => {
    setActiveWatchVideo(vid);
    setView("watch");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get("view");
    if (requestedView === "watch" || requestedView === "mine" || requestedView === "post") {
      setView(requestedView);
    }
    if (
      params.get("signin") === "1" &&
      !signinPromptedRef.current &&
      hasPrivy &&
      privy?.ready &&
      !privy?.authenticated
    ) {
      signinPromptedRef.current = true;
      privy.login?.();
    }
  }, [hasPrivy, privy]);

  return {
    view,
    setView,
    toast,
    setToast,
    flash,
    copiedKey,
    copyText,
    sessionUser,
    syncingAuth,
    myVideos,
    myVideoIdSet,
    discoverVideos,
    discoverLoading,
    activeWatchVideo,
    setActiveWatchVideo,
    confirmDeleteVideoId,
    setConfirmDeleteVideoId,
    deletingVideoId,
    refreshDiscover,
    refreshMyVideos,
    handleSignIn,
    handleSignOut,
    handleDeleteVideo,
    openWatchVideo,
  };
}
