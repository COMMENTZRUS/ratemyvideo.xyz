"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PrivyProvider, usePrivy } from "@privy-io/react-auth";
import {
  defaultSolanaRpcsPlugin,
  toSolanaWalletConnectors,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { SessionProvider, useSession } from "@/components/SessionContext";
import {
  AUTH_ROLE_STORAGE_KEY,
  AuthModeContext,
  clearStalePrivyStorage,
  hasStoredPrivySession,
  normalizeAuthRole,
  resolveActivePrivyAppId,
  syncPrivySessionOnce,
} from "@/components/AuthModeContext";

const CREATOR_PRIVY_APP_ID = (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();
const COMMENTER_PRIVY_APP_ID = (
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_PRIVY_APP_ID || ""
).trim();

function resolveAbsoluteSolanaRpc(cluster) {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/solana/rpc`;
  }
  const configured = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").trim();
  const isSafeHttp =
    /^https?:\/\//i.test(configured) && !/([?&]api[-_]?key=|%3fapi[-_]?key%3d)/i.test(configured);
  if (cluster === "mainnet") {
    if (isSafeHttp && !configured.toLowerCase().includes("devnet") && !configured.toLowerCase().includes("testnet")) {
      return configured;
    }
    return "https://api.mainnet-beta.solana.com";
  }
  if (isSafeHttp && configured.toLowerCase().includes("devnet")) {
    return configured;
  }
  return "https://api.devnet.solana.com";
}

function readStoredAuthRole() {
  if (typeof window === "undefined") return "creator";
  try {
    return normalizeAuthRole(window.localStorage.getItem(AUTH_ROLE_STORAGE_KEY));
  } catch {
    return "creator";
  }
}

function writeStoredAuthRole(role) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTH_ROLE_STORAGE_KEY, normalizeAuthRole(role));
  } catch {
    // ignore storage errors
  }
}

/**
 * Mounted inside `PrivyProvider` so clicking "Commenter Login" or "Creator Login" from ANY page
 * opens the corresponding Privy modal in-app and syncs `/api/auth/session` seamlessly.
 */
function PrivyAuthBridge({
  authRole,
  pendingLoginNonce,
  onPendingLoginHandled,
  onSyncingChange,
  onAuthError,
}) {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { sessionUser, loading: sessionLoading, refreshSession } = useSession();
  const isMountedRef = useRef(true);
  const solanaWalletsRef = useRef(solanaWallets);
  solanaWalletsRef.current = solanaWallets;
  const handledNonceRef = useRef(0);
  const autoSyncedKeyRef = useRef("");

  const privyUserId = privy?.user?.id || "";

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Reset auto-sync guard when Privy logs out or switches role
  useEffect(() => {
    if (!privy?.authenticated) {
      autoSyncedKeyRef.current = "";
    }
  }, [privy?.authenticated, authRole]);

  // Handle explicit login trigger (Commenter Login / Creator Login) once PrivyProvider is ready
  useEffect(() => {
    if (!pendingLoginNonce || handledNonceRef.current === pendingLoginNonce) return;
    if (!privy?.ready) return;

    handledNonceRef.current = pendingLoginNonce;
    onPendingLoginHandled?.();

    if (privy.authenticated && privyUserId) {
      if (sessionUser?.id) return;
      const syncKey = `${authRole}:${privyUserId}`;
      autoSyncedKeyRef.current = syncKey;
      onSyncingChange?.(true);
      onAuthError?.("");
      (async () => {
        try {
          const accessToken = (await privy.getAccessToken?.()) || "";
          await syncPrivySessionOnce({
            privyUserId,
            privyRole: authRole,
            email: privy.user?.email?.address || privy.user?.google?.email || "",
            wallet: solanaWalletsRef.current?.[0]?.address || privy.user?.wallet?.address || "",
            accessToken,
          });
          if (isMountedRef.current) {
            await refreshSession();
          }
        } catch (err) {
          autoSyncedKeyRef.current = "";
          if (isMountedRef.current) {
            onAuthError?.(err?.message || "Could not finish sign-in.");
          }
        } finally {
          if (isMountedRef.current) onSyncingChange?.(false);
        }
      })();
      return;
    }

    try {
      privy.login?.();
    } catch (err) {
      onAuthError?.(err?.message || "Could not open sign-in modal.");
    }
  }, [
    pendingLoginNonce,
    privy,
    privyUserId,
    authRole,
    sessionUser?.id,
    refreshSession,
    onPendingLoginHandled,
    onSyncingChange,
    onAuthError,
  ]);

  // Auto-sync completed Privy login -> RMV server session from any page
  useEffect(() => {
    if (sessionLoading || sessionUser?.id) return;
    if (!privy?.ready || !privy?.authenticated || !privyUserId) return;
    const syncKey = `${authRole}:${privyUserId}`;
    if (autoSyncedKeyRef.current === syncKey) return;
    autoSyncedKeyRef.current = syncKey;

    onSyncingChange?.(true);
    onAuthError?.("");
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await syncPrivySessionOnce({
          privyUserId,
          privyRole: authRole,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWalletsRef.current?.[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        if (isMountedRef.current) {
          await refreshSession();
        }
      } catch (err) {
        autoSyncedKeyRef.current = "";
        if (isMountedRef.current) {
          onAuthError?.(err?.message || "Could not finish sign-in.");
        }
      } finally {
        if (isMountedRef.current) onSyncingChange?.(false);
      }
    })();
  }, [
    sessionLoading,
    sessionUser?.id,
    privy,
    privyUserId,
    authRole,
    refreshSession,
    onSyncingChange,
    onAuthError,
  ]);

  return null;
}

function DualPrivyShell({ children }) {
  const { sessionUser } = useSession();
  const [authRole, setAuthRole] = useState("creator");
  const [pendingLoginNonce, setPendingLoginNonce] = useState(0);
  const [syncingGlobalAuth, setSyncingGlobalAuth] = useState(false);
  const [authError, setAuthError] = useState("");
  const nonceCounterRef = useRef(0);

  // Hydrate persisted role after mount only when an active Privy session exists,
  // preventing logged-out visitors from double-mounting PrivyProvider.
  useEffect(() => {
    const stored = readStoredAuthRole();
    if (stored === "commenter" && hasStoredPrivySession()) {
      setAuthRole("commenter");
    }
    function handleStorage(event) {
      if (event.key !== AUTH_ROLE_STORAGE_KEY) return;
      const next = normalizeAuthRole(event.newValue);
      if (next === "commenter" && !hasStoredPrivySession()) {
        setAuthRole("creator");
        return;
      }
      setAuthRole(next);
    }
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const activeAppId = resolveActivePrivyAppId(
    authRole,
    CREATOR_PRIVY_APP_ID,
    COMMENTER_PRIVY_APP_ID,
  );
  const usesDedicatedCommenterPrivy = Boolean(
    COMMENTER_PRIVY_APP_ID && COMMENTER_PRIVY_APP_ID !== CREATOR_PRIVY_APP_ID,
  );

  const requestLoginForRole = useCallback(
    (targetRole) => {
      const normalized = normalizeAuthRole(targetRole);
      const nextAppId = resolveActivePrivyAppId(
        normalized,
        CREATOR_PRIVY_APP_ID,
        COMMENTER_PRIVY_APP_ID,
      );
      if (!nextAppId) {
        setAuthError("Sign-in is not configured in this environment.");
        return;
      }
      setAuthError("");
      if (!sessionUser?.id && nextAppId !== activeAppId) {
        clearStalePrivyStorage();
      }
      writeStoredAuthRole(normalized);
      setAuthRole(normalized);
      nonceCounterRef.current += 1;
      setPendingLoginNonce(nonceCounterRef.current);
    },
    [activeAppId, sessionUser?.id],
  );

  const openCreatorLogin = useCallback(() => {
    requestLoginForRole("creator");
  }, [requestLoginForRole]);

  const openCommenterLogin = useCallback(() => {
    requestLoginForRole("commenter");
  }, [requestLoginForRole]);

  const resetAuthRole = useCallback(() => {
    clearStalePrivyStorage();
    writeStoredAuthRole("creator");
    setAuthRole("creator");
    setPendingLoginNonce(0);
    setAuthError("");
  }, []);

  const handlePendingHandled = useCallback(() => {
    setPendingLoginNonce(0);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError("");
  }, []);

  const config = useMemo(() => {
    const solanaConnectors =
      typeof window !== "undefined"
        ? toSolanaWalletConnectors({ shouldAutoConnect: true })
        : undefined;

    return {
      loginMethods: ["email", "google", "twitter", "wallet"],
      appearance: {
        theme: "light",
        accentColor: "#1b6d96",
        walletChainType: "ethereum-and-solana",
      },
      plugins: [defaultSolanaRpcsPlugin()],
      solana: {
        rpcs: {
          "solana:mainnet": {
            rpc: createSolanaRpc(resolveAbsoluteSolanaRpc("mainnet")),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.mainnet-beta.solana.com"),
            blockExplorerUrl: "https://solscan.io",
          },
          "solana:devnet": {
            rpc: createSolanaRpc(resolveAbsoluteSolanaRpc("devnet")),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.devnet.solana.com"),
            blockExplorerUrl: "https://solscan.io?cluster=devnet",
          },
        },
      },
      ...(solanaConnectors
        ? {
            externalWallets: {
              solana: {
                connectors: solanaConnectors,
              },
            },
          }
        : {}),
      embeddedWallets: {
        ethereum: {
          createOnLogin: "users-without-wallets",
        },
        solana: {
          createOnLogin: "users-without-wallets",
        },
      },
    };
  }, []);

  const authModeValue = useMemo(
    () => ({
      authRole,
      activeAppId,
      hasPrivy: Boolean(activeAppId),
      usesDedicatedCommenterPrivy,
      syncingGlobalAuth,
      authError,
      clearAuthError,
      openCreatorLogin,
      openCommenterLogin,
      resetAuthRole,
    }),
    [
      authRole,
      activeAppId,
      usesDedicatedCommenterPrivy,
      syncingGlobalAuth,
      authError,
      clearAuthError,
      openCreatorLogin,
      openCommenterLogin,
      resetAuthRole,
    ],
  );

  if (!activeAppId) {
    return (
      <AuthModeContext.Provider value={authModeValue}>
        {children}
      </AuthModeContext.Provider>
    );
  }

  return (
    <AuthModeContext.Provider value={authModeValue}>
      <PrivyProvider key={activeAppId} appId={activeAppId} config={config}>
        <PrivyAuthBridge
          authRole={authRole}
          pendingLoginNonce={pendingLoginNonce}
          onPendingLoginHandled={handlePendingHandled}
          onSyncingChange={setSyncingGlobalAuth}
          onAuthError={setAuthError}
        />
        {children}
      </PrivyProvider>
    </AuthModeContext.Provider>
  );
}

export function AppProviders({ children }) {
  return (
    <SessionProvider>
      <DualPrivyShell>{children}</DualPrivyShell>
    </SessionProvider>
  );
}
