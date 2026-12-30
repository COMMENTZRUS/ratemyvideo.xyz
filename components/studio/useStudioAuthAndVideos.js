"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearWebDelegatedSession } from "@commentzrus/protocol-sdk/browser";
import { useSession } from "@/components/SessionContext";
import { clearStalePrivyStorage, useAuthMode } from "@/components/AuthModeContext";

export function useStudioAuthAndVideos({ hasPrivy, privy, onVideoDeleted }) {
  const toastTimerRef = useRef(null);
  const signinPromptedRef = useRef(false);

  const {
    sessionUser,
    setSessionUser,
  } = useSession();
  const {
    syncingGlobalAuth,
    openCreatorLogin,
    openCommenterLogin,
    resetAuthRole,
  } = useAuthMode();

  const [view, setView] = useState("post");
  const [toast, setToast] = useState({ type: "", text: "" });
  const [copiedKey, setCopiedKey] = useState("");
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
    void refreshDiscover();
  }, [refreshDiscover]);

  const sessionUserId = sessionUser?.id || "";
  useEffect(() => {
    if (!sessionUserId) return;
    void refreshMyVideos();
  }, [sessionUserId, refreshMyVideos]);

  const handleSignIn = useCallback(() => {
    if (!hasPrivy) {
      flash("error", "Sign-in is not configured in this environment.");
      return;
    }
    openCreatorLogin();
  }, [hasPrivy, openCreatorLogin, flash]);

  const handleSignOut = useCallback(async () => {
    clearWebDelegatedSession();
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      await privy?.logout?.();
    } catch {
      // continue
    }
    resetAuthRole();
    clearStalePrivyStorage();
    setSessionUser(null);
    setMyVideos([]);
    flash("ok", "Signed out.");
  }, [privy, resetAuthRole, setSessionUser, flash]);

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
    const signinParam = params.get("signin");
    if (
      (signinParam === "1" || signinParam === "commenter") &&
      !signinPromptedRef.current &&
      hasPrivy &&
      !sessionUserId
    ) {
      signinPromptedRef.current = true;
      if (signinParam === "commenter") {
        openCommenterLogin();
      } else {
        openCreatorLogin();
      }
    }
  }, [hasPrivy, sessionUserId, openCreatorLogin, openCommenterLogin]);

  return {
    view,
    setView,
    toast,
    setToast,
    flash,
    copiedKey,
    copyText,
    sessionUser,
    syncingAuth: syncingGlobalAuth,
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
