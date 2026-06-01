"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import PanoramaDemoPlayer from "@/components/PanoramaDemoPlayer";

const STEPS = [
  {
    n: 1,
    title: "Upload a video",
    body: "Creator uploads to Vercel Blob; the server registers a Panorama creator video with external id ratemyvideo:{videoId}.",
    protocol: "Panorama",
  },
  {
    n: 2,
    title: "Open a review request",
    body: "Structured goals, templates, and reviewer targets live in RMV Postgres — the product layer on top of both protocols.",
    protocol: "RMV",
  },
  {
    n: 3,
    title: "Watch with ads",
    body: "Reviewers click Watch to load a Panorama playback manifest: preroll, optional midroll/postroll, milestone ingest.",
    protocol: "Panorama",
  },
  {
    n: 4,
    title: "Submit a signed review",
    body: "Review text is posted to Comment Protocol on thread https://ratemyvideo.xyz/review-requests/{id} with a wallet signature via Privy.",
    protocol: "Comment Protocol",
  },
  {
    n: 5,
    title: "Scores + upvotes",
    body: "Weighted scores and keep-watching live in Postgres (dual-write). Public thread score and upvotes come from Comment Protocol.",
    protocol: "Both",
  },
];

export default function DemoPage() {
  const [status, setStatus] = useState(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/ecosystem/status");
        const j = await res.json();
        setStatus(j);
      } catch (e) {
        setErr(e?.message || "Could not load status");
      }
    })();
  }, []);

  return (
    <main className="site demo-page">
      <nav className="nav-top">
        <Link href="/">ratemyvideo.xyz</Link>
        <div style={{ display: "flex", gap: "0.7rem", flexWrap: "wrap" }}>
          <Link href="/demo">demo</Link>
          <Link href="/dashboard">dashboard</Link>
          <Link href="/discover">discover</Link>
        </div>
      </nav>

      <header className="hero section">
        <p className="eyebrow">ecosystem showcase</p>
        <h1>both protocols, one product.</h1>
        <p className="lede">
          RateMyVideo is the reference integration for Comment Protocol (signed, portable feedback threads) and Panorama
          (creator video registration + monetized playback).
        </p>
        <ProtocolShowcase compact />
      </header>

      <section className="panel">
        <h2>Live connectivity</h2>
        {err ? <p className="msg error">{err}</p> : null}
        {!status ? (
          <p className="muted">Checking Comment Protocol and Panorama…</p>
        ) : (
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
                {status.panorama?.playbackOk ? "ok" : "check env"}
              </span>
              · server registration{" "}
              <span className={status.panorama?.serverConfigured ? "demo-ok" : "demo-warn"}>
                {status.panorama?.serverConfigured ? "configured" : "needs PANORAMA_API_KEY"}
              </span>
            </li>
          </ul>
        )}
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
            Try it on the dashboard
          </Link>
        </div>
      </section>

      <section className="panel">
        <h2>Panorama sample playback</h2>
        <p className="muted">
          Demo creator video from the Panorama catalog (<code>pub_ratemyvideo</code>). Falls back to the TopNews pilot
          until the RMV showcase is deployed on market-api.
        </p>
        <PanoramaDemoPlayer />
      </section>

      <section className="panel">
        <h2>Comment Protocol thread target</h2>
        <p className="muted">
          Each review request maps to a URL target. Reviews are canonical{" "}
          <code>comment.v1</code> documents with wallet signatures.
        </p>
        <pre className="demo-code">{`target.type = "url"
target.id   = "https://ratemyvideo.xyz/review-requests/{requestId}"
appId       = "ratemyvideo"`}</pre>
      </section>
    </main>
  );
}
