"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

export const SESSION_REFRESH_EVENT = "rmv:session-refresh";

/**
 * Broadcasts a session update across components (e.g. after login or logout) so
 * `SessionProvider` and `SiteHeader` update immediately without per-route fetches.
 * Pass `{ user }` to apply a known user immediately, or omit to re-fetch `/api/session`.
 */
export function dispatchSessionRefresh(detail = undefined) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SESSION_REFRESH_EVENT, { detail }));
}

const SessionContext = createContext({
  sessionUser: null,
  loading: false,
  refreshSession: async () => null,
  setSessionUser: () => {},
});

export function SessionProvider({ children }) {
  const [sessionUser, setSessionUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const reqSeqRef = useRef(0);

  const refreshSession = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      const res = await fetch("/api/session", { credentials: "include" });
      if (seq !== reqSeqRef.current) return null;
      if (res.status === 401) {
        setSessionUser(null);
        return null;
      }
      if (!res.ok) return null;
      const data = await res.json().catch(() => ({}));
      if (seq !== reqSeqRef.current) return null;
      const nextUser = data.user || null;
      setSessionUser(nextUser);
      return nextUser;
    } catch {
      return null;
    } finally {
      if (seq === reqSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    function onSessionRefresh(event) {
      const detail = event?.detail;
      if (detail && typeof detail === "object" && "user" in detail) {
        reqSeqRef.current += 1;
        setSessionUser(detail.user || null);
        setLoading(false);
        return;
      }
      void refreshSession();
    }
    window.addEventListener(SESSION_REFRESH_EVENT, onSessionRefresh);
    return () => window.removeEventListener(SESSION_REFRESH_EVENT, onSessionRefresh);
  }, [refreshSession]);

  const value = useMemo(
    () => ({
      sessionUser,
      loading,
      refreshSession,
      setSessionUser,
    }),
    [sessionUser, loading, refreshSession],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}
