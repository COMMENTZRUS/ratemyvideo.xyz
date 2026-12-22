"use client";

import { useEffect, useRef, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { clearWebDelegatedSession } from "@/lib/commentProtocol/webSessionKey";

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

export function HomePrivyActions() {
  const privy = usePrivy();
  const [connecting, setConnecting] = useState(false);
  const [err, setErr] = useState("");
  const pendingRedirectRef = useRef(false);

  // Sync server session automatically once Privy finishes login and updates `privy.user`
  useEffect(() => {
    if (!pendingRedirectRef.current) return;
    if (!privy.ready || !privy.authenticated || !privy.user?.id) return;
    pendingRedirectRef.current = false;

    let cancelled = false;
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: privy.user.id,
          email: privy.user.email?.address ?? "",
          wallet: privy.user.wallet?.address ?? "",
          accessToken,
        });
        if (!cancelled) {
          window.location.href = "/dashboard";
        }
      } catch (e) {
        if (!cancelled) {
          setErr(e?.message || "Could not create session");
          setConnecting(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [privy.ready, privy.authenticated, privy.user, privy]);

  async function connectAccount() {
    setErr("");
    setConnecting(true);
    try {
      if (privy.authenticated && privy.user?.id) {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: privy.user.id,
          email: privy.user.email?.address ?? "",
          wallet: privy.user.wallet?.address ?? "",
          accessToken,
        });
        window.location.href = "/dashboard";
        return;
      }
      pendingRedirectRef.current = true;
      await privy.login();
    } catch (e) {
      pendingRedirectRef.current = false;
      setErr(e?.message || "Sign-in cancelled or failed");
      setConnecting(false);
    }
  }

  async function logout() {
    setErr("");
    clearWebDelegatedSession();
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      await privy.logout?.();
      window.location.reload();
    } catch (e) {
      setErr(e?.message || "Logout failed");
    }
  }

  return (
    <div className="home-privy-actions">
      {privy.authenticated ? (
        <button className="btn btn-secondary" type="button" onClick={logout}>
          Sign out
        </button>
      ) : (
        <button
          className="btn btn-secondary"
          type="button"
          onClick={connectAccount}
          disabled={connecting || !privy.ready}
        >
          {connecting ? "Connecting…" : "Sign in"}
        </button>
      )}
      {privy.authenticated ? (
        <span className="auth-status" style={{ marginTop: 0 }}>
          Signed in{privy.user?.email?.address ? ` as ${privy.user.email.address}` : ""}
        </span>
      ) : null}
      {err ? (
        <p className="msg error" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}
