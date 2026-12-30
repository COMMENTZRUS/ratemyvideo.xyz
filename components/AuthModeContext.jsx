"use client";

import { createContext, useContext } from "react";

export const AUTH_ROLE_STORAGE_KEY = "rmv_privy_auth_role_v1";

export function normalizeAuthRole(role) {
  return role === "commenter" ? "commenter" : "creator";
}

export function resolveActivePrivyAppId(role, creatorAppId, commenterAppId) {
  const cleanCreator = String(creatorAppId || "").trim();
  const cleanCommenter = String(commenterAppId || "").trim();
  if (normalizeAuthRole(role) === "commenter") {
    return cleanCommenter || cleanCreator;
  }
  return cleanCreator || cleanCommenter;
}

export function hasStoredPrivySession() {
  if (typeof window === "undefined") return false;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("privy:")) {
        return true;
      }
    }
  } catch {
    // ignore storage restrictions
  }
  return false;
}

export function clearStalePrivyStorage() {
  if (typeof window === "undefined") return;
  try {
    const keys = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("privy:")) {
        keys.push(k);
      }
    }
    for (const k of keys) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage restrictions
  }
}

export async function clearAllClientAuth(privyLogout) {
  try {
    await privyLogout?.();
  } catch {
    // ignore Privy logout errors
  }
  clearStalePrivyStorage();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(AUTH_ROLE_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
  }
}

const inFlightSessionSyncs = new Map();

/**
 * Deduplicated `/api/auth/session` sync used by `PrivyAuthBridge`, Studio, Dashboard,
 * and `VideoCommentPool` so concurrent effects never fire duplicate session POSTs.
 */
export async function syncPrivySessionOnce({ privyUserId, privyRole = "creator", email = "", wallet = "", accessToken = "" }) {
  const normalizedRole = normalizeAuthRole(privyRole);
  const syncKey = `${normalizedRole}:${String(privyUserId || "").trim()}`;
  const existing = inFlightSessionSyncs.get(syncKey);
  if (existing) return existing;
  const run = (async () => {
    const res = await fetch("/api/auth/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        privyUserId,
        privyRole: normalizedRole,
        email,
        wallet,
        accessToken,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Could not start session");
    }
    return res.json().catch(() => ({ ok: true }));
  })();
  inFlightSessionSyncs.set(syncKey, run);
  try {
    return await run;
  } finally {
    if (inFlightSessionSyncs.get(syncKey) === run) {
      inFlightSessionSyncs.delete(syncKey);
    }
  }
}

export const AuthModeContext = createContext({
  authRole: "creator",
  activeAppId: "",
  hasPrivy: false,
  usesDedicatedCommenterPrivy: false,
  syncingGlobalAuth: false,
  authError: "",
  clearAuthError: () => {},
  openCreatorLogin: () => {},
  openCommenterLogin: () => {},
  resetAuthRole: () => {},
});

export function useAuthMode() {
  return useContext(AuthModeContext);
}
