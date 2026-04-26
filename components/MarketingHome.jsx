"use client";

import { useState } from "react";
import Link from "next/link";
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

function sharedSections() {
  return (
    <>
      <section className="section card">
        <h2>How it works</h2>
        <ol>
          <li>
            <strong>Sign in</strong> with Privy, then open the dashboard.
          </li>
          <li>
            <strong>Upload a video</strong> to Blob, save it, and publish a <strong>review request</strong> with goals and
            how many reviewers you want.
          </li>
          <li>
            <strong>Reviewers</strong> browse open requests, watch your file, and submit one critique each. When the
            target count is hit, the request closes automatically.
          </li>
        </ol>
      </section>

      <section className="section card">
        <h2>Business summary</h2>
        <p>
          ratemyvideo.xyz is a crypto-native feedback marketplace where creators upload videos and pay verified reviewers
          to provide structured critiques. This build ships the creator upload + reviewer request loop; payments and
          escrow can layer on next.
        </p>
      </section>

      <section className="section grid-2">
        <article className="card" id="upload">
          <h2>For creators</h2>
          <p>Upload, set goals, and invite the crowd to comment with signal.</p>
          <ul>
            <li>Structured written reviews</li>
            <li>Per-request reviewer caps</li>
            <li>Your videos stay under your account</li>
          </ul>
        </article>
        <article className="card" id="reviewers">
          <h2>For reviewers</h2>
          <p>Open requests from other creators and leave one review each.</p>
          <ul>
            <li>Watch the Blob-hosted file</li>
            <li>Submit detailed feedback</li>
            <li>Reputation-friendly single submission per request</li>
          </ul>
        </article>
      </section>

      <footer className="section footer" id="campaign">
        <p>
          RateMyVideo · <Link href="/dashboard">Dashboard</Link> · <Link href="/discover">Discover</Link> ·{" "}
          <Link href="/privacy">Privacy</Link> ·{" "}
          <Link href="/terms">Terms</Link> · <Link href="/admin">Admin</Link>
        </p>
      </footer>
    </>
  );
}

function MarketingWithoutPrivy() {
  return (
    <main className="site">
      <nav className="nav-top">
        <Link href="/dashboard">Dashboard — upload &amp; requests</Link>
      </nav>

      <header className="hero section">
        <p className="eyebrow">RateMyVideo.xyz</p>
        <h1>Pay real reviewers. Get real feedback. Before you publish.</h1>
        <p className="lede">
          Upload your video, open a reviewer request, and collect structured feedback from other logged-in users.
        </p>
        <div className="cta-row">
          <Link className="btn btn-primary" href="/dashboard">
            Go to dashboard
          </Link>
        </div>
        <p className="auth-status">Configure NEXT_PUBLIC_PRIVY_APP_ID for Privy login.</p>
      </header>

      {sharedSections()}
    </main>
  );
}

function MarketingWithPrivy() {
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
    <main className="site">
      <nav className="nav-top">
        <Link href="/dashboard">Dashboard — upload &amp; requests</Link>
      </nav>

      <header className="hero section">
        <p className="eyebrow">RateMyVideo.xyz</p>
        <h1>Pay real reviewers. Get real feedback. Before you publish.</h1>
        <p className="lede">
          Upload your video, open a reviewer request, and collect structured feedback from other logged-in users.
          Built with Privy and Vercel Blob.
        </p>
        <div className="cta-row">
          <Link className="btn btn-primary" href="/dashboard">
            Go to dashboard
          </Link>
          {privy.authenticated ? (
            <button className="btn btn-secondary" type="button" onClick={logout}>
              Logout
            </button>
          ) : (
            <button className="btn btn-secondary" type="button" onClick={connectAccount} disabled={connecting}>
              {connecting ? "Connecting…" : "Privy login"}
            </button>
          )}
        </div>
        <p className="auth-status">{authLabel}</p>
        {err ? (
          <p className="msg error" role="alert">
            {err}
          </p>
        ) : null}
      </header>

      {sharedSections()}
    </main>
  );
}

export function MarketingHome() {
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  if (!hasPrivy) {
    return <MarketingWithoutPrivy />;
  }
  return <MarketingWithPrivy />;
}
