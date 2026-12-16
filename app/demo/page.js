"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import PanoramaDemoPlayer from "@/components/PanoramaDemoPlayer";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import { SiteHeader } from "@/components/SiteHeader";
import { getRmvPublicOrigin } from "@/lib/commentProtocol/target";

const STEPS = [
  {
    n: 1,
    title: "Upload a video",
    body: "Creator uploads to Vercel Blob; the server registers a Panorama creator video linked to the upload.",
    protocol: "Panorama",
  },
  {
    n: 2,
    title: "Open a review request",
    body: "Structured goals, rubric templates, hook windows, and reviewer targets live in Postgres.",
    protocol: "RMV",
  },
  {
    n: 3,
    title: "Watch with Panorama (or direct fallback)",
    body: "Reviewers watch via Panorama playback manifests with automatic direct-Blob fallback and hook-window enforcement.",
    protocol: "Panorama",
  },
  {
    n: 4,
    title: "Submit a signed review",
    body: "Structured critiques save atomically in RMV and optionally publish signed comment.v1 documents to Comment Protocol.",
    protocol: "Comment Protocol",
  },
  {
    n: 5,
    title: "Fund & settle Solana bounties",
    body: "KYC-verified creators fund escrow on Solana and settle payouts to top-ranked reviewers.",
    protocol: "Solana",
  },
];

export default function DemoPage() {
  const [status, setStatus] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/ecosystem/status", { signal: ac.signal });
        const j = await res.json().catch(() => ({}));
        if (ac.signal.aborted) return;
        if (!res.ok) {
          setErr(j.error || `Status check failed (${res.status})`);
          return;
        }
        setStatus(j);
      } catch (e) {
        if (!ac.signal.aborted) setErr(e?.message || "Could not load status");
      }
    })();
    return () => ac.abort();
  }, []);

  return (
    <main className="site demo-page">
      <SiteHeader />

      <header className="hero section">
        <p className="eyebrow">ecosystem showcase</p>
        <h1>both protocols, one product.</h1>
        <p className="lede">
          RateMyVideo is the reference integration for Comment Protocol (signed, portable feedback threads), Panorama
          (creator video registration + monetized playback), and Solana bounties.
        </p>
        <ProtocolShowcase compact />
      </header>

      <section className="panel">
        <h2>Live connectivity</h2>
        {err ? (
          <p className="msg error" role="alert">
            {err}
          </p>
        ) : null}
        {!status && !err ? (
          <p className="muted">Checking Comment Protocol, Panorama, and Solana…</p>
        ) : status ? (
          <ul className="demo-status-list">
            <li>
              <strong>Comment Protocol</strong> — app <code>{status.commentProtocol?.appId}</code>{" "}
              <span className={status.commentProtocol?.ok ? "demo-ok" : "demo-warn"}>
                {status.commentProtocol?.ok ? "reachable" : "unreachable"}
              </span>
            </li>
            <li>
              <strong>Panorama Market</strong> — playback{" "}
              <span className={status.panorama?.playbackOk ? "demo-ok" : "demo-warn"}>
                {status.panorama?.playbackOk ? "ok" : "unavailable"}
              </span>{" "}
              · server registration{" "}
              <span className={status.panorama?.serverConfigured ? "demo-ok" : "demo-warn"}>
                {status.panorama?.serverConfigured ? "configured" : "not configured"}
              </span>
            </li>
            <li>
              <strong>Solana Escrow</strong> ({status.solana?.network || "devnet"}) —{" "}
              <span className={status.solana?.configured ? "demo-ok" : "demo-warn"}>
                {status.solana?.configured ? "configured" : "not configured"}
              </span>
              {status.solana?.treasuryBalanceSol != null
                ? ` · treasury ${status.solana.treasuryBalanceSol} SOL`
                : ""}
            </li>
          </ul>
        ) : null}
      </section>

      <section className="panel">
        <h2>End-to-end flow</h2>
        <ol className="demo-steps">
          {STEPS.map((s) => (
            <li key={s.n}>
              <div className="demo-step-head">
                <span className="demo-step-n">{s.n}</span>
                <strong>{s.title}</strong>
                <span className="demo-protocol-tag">{s.protocol}</span>
              </div>
              <p className="muted">{s.body}</p>
            </li>
          ))}
        </ol>
        <div className="cta-row" style={{ marginTop: "1rem" }}>
          <Link className="btn btn-primary" href="/dashboard">
            Try it in the studio
          </Link>
        </div>
      </section>

      <section className="panel">
        <h2>Panorama sample playback + embedded comments</h2>
        <p className="muted">
          Demo creator video from the Panorama catalog (<code>pub_ratemyvideo</code>), with live
          Comment Protocol embedded comments right below.
        </p>
        <PanoramaDemoPlayer />
        <CommentProtocolEmbed
          targetUrl={`${getRmvPublicOrigin()}/demo`}
          shareUrl={`${getRmvPublicOrigin()}/demo`}
          minHeight={420}
          title="Comment Protocol discussion for RateMyVideo demo"
        />
      </section>

      <section className="panel">
        <h2>Comment Protocol thread target</h2>
        <p className="muted">
          Each review request maps to a canonical URL target. Reviews are signed{" "}
          <code>comment.v1</code> documents.
        </p>
        <pre className="demo-code">{`target.type = "url"
target.id   = "https://ratemyvideo.xyz/review-requests/{requestId}"
appId       = "ratemyvideo"`}</pre>
      </section>
    </main>
  );
}
