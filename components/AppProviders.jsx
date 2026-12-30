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
    return normalizeAuthRole(window.sessionStorage.getItem(AUTH_ROLE_STORAGE_KEY));
  } catch {
    return "creator";
  }
}

function writeStoredAuthRole(role) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(AUTH_ROLE_STORAGE_KEY, normalizeAuthRole(role));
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
  const handledNonceRef = useRef(0);
  const autoSyncedKeyRef = useRef("");

  const privyUserId = privy?.user?.id || "";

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
      let cancelled = false;
      onSyncingChange?.(true);
      onAuthError?.("");
      (async () => {
        try {
          const accessToken = (await privy.getAccessToken?.()) || "";
          await syncPrivySessionOnce({
            privyUserId,
            privyRole: authRole,
            email: privy.user?.email?.address || privy.user?.google?.email || "",
            wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
            accessToken,
          });
          if (!cancelled) {
            await refreshSession();
          }
        } catch (err) {
          if (!cancelled) {
            onAuthError?.(err?.message || "Could not finish sign-in.");
          }
        } finally {
          if (!cancelled) onSyncingChange?.(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    try {
      privy.login?.();
    } catch (err) {
      onAuthError?.(err?.message || "Could not open sign-in modal.");
    }
    return undefined;
  }, [
    pendingLoginNonce,
    privy,
    privyUserId,
    authRole,
    solanaWallets,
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

    let cancelled = false;
    onSyncingChange?.(true);
    onAuthError?.("");
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await syncPrivySessionOnce({
          privyUserId,
          privyRole: authRole,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        if (!cancelled) {
          await refreshSession();
        }
      } catch (err) {
        if (!cancelled) {
          onAuthError?.(err?.message || "Could not finish sign-in.");
        }
      } finally {
        if (!cancelled) onSyncingChange?.(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    sessionLoading,
    sessionUser?.id,
    privy,
    privyUserId,
    authRole,
    solanaWallets,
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

  // Hydrate persisted role after mount so SSR and initial client hydration match
  useEffect(() => {
    const stored = readStoredAuthRole();
    if (stored !== "creator") {
      setAuthRole(stored);
    }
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
