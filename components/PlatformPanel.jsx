"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

export function PlatformPanel({ flash, videos, myRequests, refreshLists }) {
  const [platformReqId, setPlatformReqId] = useState("");
  const [platformVideoId, setPlatformVideoId] = useState("");
  const [videoPublic, setVideoPublic] = useState(false);
  const [reviewerBio, setReviewerBio] = useState("");
  const [reviewerSpec, setReviewerSpec] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [liveSessionId, setLiveSessionId] = useState("");
  const [liveMsg, setLiveMsg] = useState("");
  const [liveFeed, setLiveFeed] = useState("");
  const [bountyCents, setBountyCents] = useState(50000);
  const [fundRail, setFundRail] = useState("solana_privy");
  const [fundTxRef, setFundTxRef] = useState("");
  const [bidCents, setBidCents] = useState(1000);
  const [predQuestion, setPredQuestion] = useState("Will this outperform median engagement?");
  const [marketId, setMarketId] = useState("");
  const [kycStatus, setKycStatus] = useState("not_started");
  const [kycProvider, setKycProvider] = useState("mock");
  const [kycUrl, setKycUrl] = useState("");
  const [payoutRail, setPayoutRail] = useState("solana_privy");
  const [payoutHandle, setPayoutHandle] = useState("");
  const [payoutAccounts, setPayoutAccounts] = useState([]);
  const [ledgerPreview, setLedgerPreview] = useState("");
  const [ttTitle, setTtTitle] = useState("Thumbnail test");
  const [ttAUrl, setTtAUrl] = useState("https://");
  const [ttAHead, setTtAHead] = useState("Title A");
  const [ttBUrl, setTtBUrl] = useState("https://");
  const [ttBHead, setTtBHead] = useState("Title B");

  const loadProfile = useCallback(async () => {
    const res = await fetch("/api/reviewer-profile", { credentials: "include" });
    if (!res.ok) return;
    const j = await res.json();
    setReviewerBio(j.profile?.bio || "");
    setReviewerSpec(j.profile?.specialties || "");
  }, []);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    (async () => {
      const [kRes, pRes] = await Promise.all([
        fetch("/api/kyc/status", { credentials: "include" }),
        fetch("/api/payout-accounts", { credentials: "include" }),
      ]);
      if (kRes.ok) {
        const kj = await kRes.json();
        setKycStatus(kj.kyc?.status || "not_started");
        setKycProvider(kj.kyc?.provider || "mock");
      }
      if (pRes.ok) {
        const pj = await pRes.json();
        setPayoutAccounts(pj.accounts || []);
      }
    })();
  }, []);

  useEffect(() => {
    if (myRequests?.[0]?.id && !platformReqId) setPlatformReqId(myRequests[0].id);
  }, [myRequests, platformReqId]);

  useEffect(() => {
    if (videos?.[0]?.id && !platformVideoId) setPlatformVideoId(videos[0].id);
  }, [videos, platformVideoId]);

  async function saveProfile() {
    flash("", "");
    const res = await fetch("/api/reviewer-profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ bio: reviewerBio, specialties: reviewerSpec }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Profile update failed");
    flash("ok", "Reviewer profile updated.");
    await refreshLists();
  }

  async function saveVideoDiscover() {
    if (!platformVideoId) return flash("error", "Pick a video.");
    flash("", "");
    const res = await fetch(`/api/videos/${platformVideoId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isPublic: videoPublic }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Update failed");
    flash("ok", videoPublic ? "Video is public on /discover." : "Video is private.");
    await refreshLists();
  }

  async function registerWebhook() {
    flash("", "");
    const res = await fetch("/api/agent-webhooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ url: webhookUrl }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Webhook failed");
    flash("ok", "Agent webhook registered (fires on new reviews for your requests).");
  }

  async function openLiveSession() {
    if (!platformReqId) return flash("error", "Pick a review request.");
    flash("", "");
    const res = await fetch("/api/live-sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ reviewRequestId: platformReqId }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Live session failed");
    setLiveSessionId(j.sessionId || "");
    flash("ok", `Live session ${j.sessionId || ""} — poll messages below.`);
  }

  async function pollLive() {
    if (!platformReqId) return;
    const res = await fetch(`/api/review-requests/${platformReqId}/live-session`, { credentials: "include" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Poll failed");
    setLiveFeed(JSON.stringify(j, null, 2));
    if (j.session?.id) setLiveSessionId(j.session.id);
  }

  async function sendLive() {
    if (!liveSessionId) return flash("error", "Create or poll a session first.");
    const res = await fetch(`/api/live-sessions/${liveSessionId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ body: liveMsg }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Send failed");
    setLiveMsg("");
    flash("ok", "Message sent.");
    await pollLive();
  }

  async function postBounty() {
    if (!platformReqId) return;
    const res = await fetch(`/api/review-requests/${platformReqId}/bounty`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ amountCents: Number(bountyCents) || 0, minTopPercentile: 10 }),
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? "Bounty recorded (off-chain)." : j.error || "Failed");
  }

  async function startKyc() {
    flash("", "");
    const res = await fetch("/api/kyc/start", { method: "POST", credentials: "include" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "KYC start failed");
    setKycStatus(j.status || "pending");
    setKycProvider(j.provider || "mock");
    setKycUrl(j.providerUrl || "");
    flash("ok", `KYC status: ${j.status || "pending"}`);
  }

  async function addPayout() {
    flash("", "");
    const res = await fetch("/api/payout-accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ rail: payoutRail, handle: payoutHandle, isDefault: true }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Payout account failed");
    const listRes = await fetch("/api/payout-accounts", { credentials: "include" });
    const listJ = await listRes.json().catch(() => ({}));
    setPayoutAccounts(listJ.accounts || []);
    setPayoutHandle("");
    flash("ok", "Payout account saved.");
  }

  async function fundBountyEscrow() {
    if (!platformReqId) return;
    flash("", "");
    const res = await fetch(`/api/review-requests/${platformReqId}/bounty/fund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ rail: fundRail, txRef: fundTxRef }),
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? "Escrow funded in ledger." : j.error || "Fund failed");
  }

  async function settleBountyNow() {
    if (!platformReqId) return;
    flash("", "");
    const res = await fetch(`/api/review-requests/${platformReqId}/bounty/settle`, {
      method: "POST",
      credentials: "include",
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? `Settled winners: ${j.winnerCount || 0}` : j.error || "Settle failed");
  }

  async function loadLedger() {
    const res = await fetch("/api/wallet-ledger?limit=20", { credentials: "include" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) return flash("error", j.error || "Ledger fetch failed");
    setLedgerPreview(JSON.stringify(j.entries || [], null, 2));
  }

  async function postBid() {
    if (!platformReqId) return;
    const res = await fetch(`/api/review-requests/${platformReqId}/auction`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ bidCents: Number(bidCents) || 0, note: "Review bid" }),
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? "Bid stored." : j.error || "Failed");
  }

  async function createMarket() {
    if (!platformReqId) return;
    const res = await fetch(`/api/review-requests/${platformReqId}/prediction-markets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ question: predQuestion }),
    });
    const j = await res.json().catch(() => ({}));
    if (res.ok && j.marketId) setMarketId(j.marketId);
    flash(res.ok ? "ok" : "error", res.ok ? `Market ${j.marketId}` : j.error || "Failed");
  }

  async function tradeYes() {
    if (!marketId) return flash("error", "Set market id from create response.");
    const res = await fetch(`/api/prediction-markets/${marketId}/trade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ side: "yes", units: 2 }),
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? "Traded (toy pool)." : j.error || "Failed");
  }

  async function createThumbTest() {
    const res = await fetch("/api/thumbnail-tests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        title: ttTitle,
        goals: "Which thumbnail + title would you click?",
        reviewerTarget: 10,
        variants: [
          { label: "A", thumbnailUrl: ttAUrl, headline: ttAHead },
          { label: "B", thumbnailUrl: ttBUrl, headline: ttBHead },
        ],
      }),
    });
    const j = await res.json().catch(() => ({}));
    flash(res.ok ? "ok" : "error", res.ok ? "Thumbnail/title test created." : j.error || "Failed");
    await refreshLists();
  }

  return (
    <section className="panel">
      <h2>6. Extended platform (roadmap features)</h2>
      <p className="muted">
        APIs for discovery, thumbnail/title tests, bounties, auctions, toy prediction pools, stakes/NFT stubs, live
        polling chat, DMs, group rooms, agent webhooks, iterations, readiness, exports, and more.{" "}
        <Link href="/discover">Open public discover feed →</Link> ·{" "}
        <a href="/api/v1/status" target="_blank" rel="noreferrer">
          API v1 status JSON
        </a>
      </p>

      <div className="field">
        <label>Target review request (for most actions)</label>
        <select value={platformReqId} onChange={(e) => setPlatformReqId(e.target.value)}>
          <option value="">Select…</option>
          {(myRequests || []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.video_title} — {r.id.slice(0, 12)}…
            </option>
          ))}
        </select>
      </div>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>Reviewer profile &amp; discover</summary>
        <div className="field">
          <label>Bio</label>
          <textarea value={reviewerBio} onChange={(e) => setReviewerBio(e.target.value)} rows={3} />
        </div>
        <div className="field">
          <label>Specialties (comma-separated)</label>
          <input value={reviewerSpec} onChange={(e) => setReviewerSpec(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" onClick={saveProfile}>
          Save profile
        </button>
        <div className="field" style={{ marginTop: "1rem" }}>
          <label>Video for discover visibility</label>
          <select value={platformVideoId} onChange={(e) => setPlatformVideoId(e.target.value)}>
            {(videos || []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}>
          <input type="checkbox" checked={videoPublic} onChange={(e) => setVideoPublic(e.target.checked)} />
          List on public discover feed
        </label>
        <button type="button" className="btn btn-secondary" style={{ marginTop: 8 }} onClick={saveVideoDiscover}>
          Apply video visibility
        </button>
      </details>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>Agent webhooks &amp; live session (polling)</summary>
        <div className="field">
          <label>HTTPS webhook URL</label>
          <input value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} placeholder="https://…" />
        </div>
        <button type="button" className="btn btn-secondary" onClick={registerWebhook}>
          Register webhook
        </button>
        <p className="muted" style={{ marginTop: "0.75rem" }}>
          Live: creator opens a session; reviewers poll JSON and post messages (no WebSockets in this build).
        </p>
        <button type="button" className="btn btn-primary" onClick={openLiveSession}>
          Open live session (creator)
        </button>
        <button type="button" className="btn btn-secondary" style={{ marginLeft: 8 }} onClick={pollLive}>
          Poll messages
        </button>
        <div className="field" style={{ marginTop: 8 }}>
          <label>Session id (from poll or create)</label>
          <input value={liveSessionId} onChange={(e) => setLiveSessionId(e.target.value)} />
        </div>
        <textarea
          style={{ width: "100%", minHeight: 48 }}
          value={liveMsg}
          onChange={(e) => setLiveMsg(e.target.value)}
          placeholder="Live comment…"
        />
        <button type="button" className="btn btn-primary" onClick={sendLive}>
          Send live message
        </button>
        {liveFeed ? (
          <pre style={{ fontSize: "0.75rem", maxHeight: 180, overflow: "auto", marginTop: 8 }}>{liveFeed}</pre>
        ) : null}
      </details>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>KYC + payout rails (Solana / Privy / Stripe)</summary>
        <p className="muted">
          KYC required before funding or settling bounties. Choose payout accounts for reviewer rewards.
        </p>
        <div className="field">
          <label>KYC status</label>
          <input value={`${kycStatus} (${kycProvider})`} readOnly />
        </div>
        <button type="button" className="btn btn-secondary" onClick={startKyc}>
          Start / refresh KYC
        </button>
        {kycUrl ? (
          <a className="btn btn-secondary" href={kycUrl} target="_blank" rel="noreferrer" style={{ marginLeft: 8 }}>
            Open KYC provider
          </a>
        ) : null}

        <div className="field" style={{ marginTop: 10 }}>
          <label>Payout rail</label>
          <select value={payoutRail} onChange={(e) => setPayoutRail(e.target.value)}>
            <option value="solana_privy">Solana via Privy wallet</option>
            <option value="stripe">Stripe destination</option>
          </select>
        </div>
        <div className="field">
          <label>Payout handle (wallet address or Stripe destination id)</label>
          <input value={payoutHandle} onChange={(e) => setPayoutHandle(e.target.value)} />
        </div>
        <button type="button" className="btn btn-secondary" onClick={addPayout}>
          Save payout account
        </button>
        {payoutAccounts.length ? (
          <pre style={{ marginTop: 8, fontSize: "0.75rem", maxHeight: 180, overflow: "auto" }}>
            {JSON.stringify(payoutAccounts, null, 2)}
          </pre>
        ) : null}
      </details>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>Market stubs (bounty, auction, prediction)</summary>
        <div className="field">
          <label>Bounty amount (cents, recorded only)</label>
          <input type="number" value={bountyCents} onChange={(e) => setBountyCents(Number(e.target.value) || 0)} />
        </div>
        <button type="button" className="btn btn-secondary" onClick={postBounty}>
          Post bounty
        </button>
        <div className="field" style={{ marginTop: 8 }}>
          <label>Escrow funding rail</label>
          <select value={fundRail} onChange={(e) => setFundRail(e.target.value)}>
            <option value="solana_privy">Solana via Privy</option>
            <option value="stripe">Stripe</option>
          </select>
        </div>
        <div className="field">
          <label>Funding reference (tx id / payment id)</label>
          <input value={fundTxRef} onChange={(e) => setFundTxRef(e.target.value)} placeholder="optional" />
        </div>
        <button type="button" className="btn btn-secondary" onClick={fundBountyEscrow}>
          Fund bounty escrow
        </button>
        <button type="button" className="btn btn-secondary" style={{ marginLeft: 8 }} onClick={settleBountyNow}>
          Settle bounty now
        </button>
        <button type="button" className="btn btn-secondary" style={{ marginLeft: 8 }} onClick={loadLedger}>
          Load ledger
        </button>
        {ledgerPreview ? (
          <pre style={{ marginTop: 8, fontSize: "0.75rem", maxHeight: 180, overflow: "auto" }}>{ledgerPreview}</pre>
        ) : null}
        <div className="field" style={{ marginTop: 8 }}>
          <label>Auction bid (cents)</label>
          <input type="number" value={bidCents} onChange={(e) => setBidCents(Number(e.target.value) || 0)} />
        </div>
        <button type="button" className="btn btn-secondary" onClick={postBid}>
          Place bid
        </button>
        <div className="field" style={{ marginTop: 8 }}>
          <label>Prediction question</label>
          <input value={predQuestion} onChange={(e) => setPredQuestion(e.target.value)} />
        </div>
        <button type="button" className="btn btn-secondary" onClick={createMarket}>
          Create toy market
        </button>
        <div className="field" style={{ marginTop: 8 }}>
          <label>Market id</label>
          <input value={marketId} onChange={(e) => setMarketId(e.target.value)} placeholder="pdm_…" />
        </div>
        <button type="button" className="btn btn-secondary" onClick={tradeYes}>
          Trade YES (+2 units)
        </button>
      </details>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>Thumbnail + title click test</summary>
        <div className="field">
          <label>Title</label>
          <input value={ttTitle} onChange={(e) => setTtTitle(e.target.value)} />
        </div>
        <div className="field">
          <label>Variant A image URL</label>
          <input value={ttAUrl} onChange={(e) => setTtAUrl(e.target.value)} />
        </div>
        <div className="field">
          <label>Variant A headline</label>
          <input value={ttAHead} onChange={(e) => setTtAHead(e.target.value)} />
        </div>
        <div className="field">
          <label>Variant B image URL</label>
          <input value={ttBUrl} onChange={(e) => setTtBUrl(e.target.value)} />
        </div>
        <div className="field">
          <label>Variant B headline</label>
          <input value={ttBHead} onChange={(e) => setTtBHead(e.target.value)} />
        </div>
        <button type="button" className="btn btn-primary" onClick={createThumbTest}>
          Create thumbnail/title test
        </button>
      </details>

      <details style={{ marginTop: "0.75rem" }}>
        <summary>Creator tools (links use selected request)</summary>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          <a
            className="btn btn-secondary"
            href={platformReqId ? `/api/review-requests/${platformReqId}/readiness` : "#"}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => !platformReqId && e.preventDefault()}
          >
            Readiness JSON
          </a>
          <a
            className="btn btn-secondary"
            href={platformReqId ? `/api/review-requests/${platformReqId}/performance` : "#"}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => !platformReqId && e.preventDefault()}
          >
            Performance heuristic
          </a>
          <a
            className="btn btn-secondary"
            href={platformReqId ? `/api/review-requests/${platformReqId}/edit-suggestions` : "#"}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => !platformReqId && e.preventDefault()}
          >
            Edit suggestions
          </a>
          <a
            className="btn btn-secondary"
            href={platformReqId ? `/api/review-requests/${platformReqId}/export/premiere` : "#"}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => !platformReqId && e.preventDefault()}
          >
            Download Premiere CSV
          </a>
          <a className="btn btn-secondary" href="/api/insights/genre?category=ads" target="_blank" rel="noreferrer">
            Genre insight (ads)
          </a>
        </div>
      </details>
    </section>
  );
}
