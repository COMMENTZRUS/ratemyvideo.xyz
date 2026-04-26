"use client";

import { useState } from "react";
import { usePrivy } from "@privy-io/react-auth";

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

  const authLabel = privy.authenticated
    ? `Signed in${privy.user?.email?.address ? ` as ${privy.user.email.address}` : ""}`
    : "Privy login ready";

  async function connectAccount() {
    setErr("");
    setConnecting(true);
    try {
      if (!privy.authenticated) {
        await privy.login();
      }
      const u = privy.user;
      if (u?.id) {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: u.id,
          email: u.email?.address ?? "",
          wallet: u.wallet?.address ?? "",
          accessToken,
        });
        window.location.href = "/dashboard";
      }
    } catch (e) {
      setErr(e?.message || "Could not connect");
    } finally {
      setConnecting(false);
    }
  }

  async function logout() {
    setErr("");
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
          Logout
        </button>
      ) : (
        <button className="btn btn-secondary" type="button" onClick={connectAccount} disabled={connecting}>
          {connecting ? "Connecting…" : "Privy login"}
        </button>
      )}
      <p className="auth-status">{authLabel}</p>
      {err ? (
        <p className="msg error" role="alert">
          {err}
        </p>
      ) : null}
    </div>
  );
}
