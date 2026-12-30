"use client";

import { useState } from "react";
import { fetchReviewRequestThread } from "@/lib/commentProtocol/adapter";
import { RequestDetailsCard } from "@/components/dashboard/RequestDetailsCard";

const DEFAULT_SOLANA_NETWORK = ["mainnet", "mainnet-beta"].includes(
  String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").trim().toLowerCase(),
)
  ? "mainnet-beta"
  : "devnet";

export function RequestsAndAbTab({
  videos,
  templates,
  myRequests,
  abCampaigns,
  reqVideoId,
  setReqVideoId,
  refreshLists,
  copyShareUrl,
  flash,
}) {
  // Review request creation form
  const [goals, setGoals] = useState("");
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [templateSlug, setTemplateSlug] = useState("general");
  const [reviewMode, setReviewMode] = useState("full");
  const [hookSeconds, setHookSeconds] = useState(10);
  const [creatingReq, setCreatingReq] = useState(false);

  // A/B campaign creation form
  const [abTitle, setAbTitle] = useState("");
  const [abVideoA, setAbVideoA] = useState("");
  const [abVideoB, setAbVideoB] = useState("");
  const [abGoals, setAbGoals] = useState("");
  const [abTarget, setAbTarget] = useState(10);
  const [abMode, setAbMode] = useState("full");
  const [abHookSec, setAbHookSec] = useState(10);
  const [creatingAb, setCreatingAb] = useState(false);
  const [abInsight, setAbInsight] = useState(null);
  const [loadingAbId, setLoadingAbId] = useState("");

  // Expanded request details, summary, readiness, bounties
  const [expandedRequestId, setExpandedRequestId] = useState("");
  const [expandedReviews, setExpandedReviews] = useState([]);
  const [summaryData, setSummaryData] = useState(null);
  const [readinessData, setReadinessData] = useState(null);
  const [loadingInsight, setLoadingInsight] = useState("");
  const [bountyDrafts, setBountyDrafts] = useState({});
  const [bountyRefreshKey, setBountyRefreshKey] = useState(0);
  const [busyAction, setBusyAction] = useState("");
  const [partialSettlements, setPartialSettlements] = useState({});

  const selectedTemplate = templates.find((t) => t.slug === templateSlug);

  async function handleCreateRequest(e) {
    e.preventDefault();
    if (!reqVideoId) {
      flash("error", "Select a video first.");
      return;
    }
    setCreatingReq(true);
    try {
      const res = await fetch("/api/review-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          videoId: reqVideoId,
          goals: goals.trim(),
          reviewerTarget: Number(reviewerTarget) || 10,
          templateSlug,
          reviewMode,
          hookSeconds: Number(hookSeconds) || 10,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create request");
      setGoals("");
      await refreshLists();
      flash("ok", "Review request published.");
    } catch (err) {
      flash("error", err?.message || "Could not create review request.");
    } finally {
      setCreatingReq(false);
    }
  }

  async function updateRequestStatus(requestId, status) {
    setBusyAction(`status:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Status update failed");
      await refreshLists();
      flash("ok", `Request marked ${status}.`);
    } catch (err) {
      flash("error", err?.message || "Could not update request status.");
    } finally {
      setBusyAction("");
    }
  }

  async function deleteRequest(requestId) {
    setBusyAction(`delreq:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}`, {
        method: "DELETE",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Delete failed");
      if (expandedRequestId === requestId) setExpandedRequestId("");
      await refreshLists();
      flash("ok", "Review request deleted.");
    } catch (err) {
      flash("error", err?.message || "Could not delete request.");
    } finally {
      setBusyAction("");
    }
  }

  async function handleCreateAb(e) {
    e.preventDefault();
    if (!abVideoA || !abVideoB || abVideoA === abVideoB) {
      flash("error", "Pick two different videos for Variant A and Variant B.");
      return;
    }
    setCreatingAb(true);
    try {
      const res = await fetch("/api/ab-campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: abTitle.trim() || "A/B video comparison",
          goals: abGoals.trim(),
          reviewerTarget: Number(abTarget) || 10,
          templateSlug,
          reviewMode: abMode,
          hookSeconds: Number(abHookSec) || 10,
          variants: [
            { videoId: abVideoA, label: "A" },
            { videoId: abVideoB, label: "B" },
          ],
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create A/B campaign");
      setAbTitle("");
      setAbGoals("");
      await refreshLists();
      flash("ok", "A/B campaign launched with review requests for both cuts.");
    } catch (err) {
      flash("error", err?.message || "Could not create A/B campaign.");
    } finally {
      setCreatingAb(false);
    }
  }

  async function loadAbInsight(campaignId) {
    setLoadingAbId(campaignId);
    try {
      const res = await fetch(`/api/ab-campaigns/${encodeURIComponent(campaignId)}`, {
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not load comparison");
      setAbInsight(j);
    } catch (err) {
      flash("error", err?.message || "Could not load A/B comparison.");
    } finally {
      setLoadingAbId("");
    }
  }

  async function reloadReviews(requestId) {
    try {
      const [revRes, readyRes] = await Promise.all([
        fetch(`/api/review-requests/${encodeURIComponent(requestId)}/reviews`, {
          credentials: "include",
        }),
        fetch(`/api/review-requests/${encodeURIComponent(requestId)}/readiness`, {
          credentials: "include",
        }),
      ]);
      if (revRes.ok) {
        setExpandedReviews((await revRes.json()).reviews || []);
      }
      if (readyRes.ok) {
        setReadinessData((await readyRes.json()).readiness || null);
      }
      void fetchReviewRequestThread(requestId).catch(() => {});
    } catch {
      flash("error", "Could not load reviews.");
    }
  }

  async function toggleReviews(requestId) {
    if (expandedRequestId === requestId) {
      setExpandedRequestId("");
      setExpandedReviews([]);
      setSummaryData(null);
      setReadinessData(null);
      return;
    }
    setExpandedRequestId(requestId);
    setSummaryData(null);
    setReadinessData(null);
    await reloadReviews(requestId);
  }

  async function loadSummary(requestId) {
    setLoadingInsight(`sum:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/summary`, {
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not generate summary");
      setSummaryData({ requestId, ...j });
    } catch (err) {
      flash("error", err?.message || "Could not load summary.");
    } finally {
      setLoadingInsight("");
    }
  }

  async function postBounty(requestId) {
    const dollars = Number(bountyDrafts[requestId]?.dollars ?? 25);
    const pct = Number(bountyDrafts[requestId]?.pct ?? 20);
    const amountCents = Math.round(dollars * 100);
    if (!Number.isFinite(amountCents) || amountCents < 100) {
      flash("error", "Minimum bounty is $1.00.");
      return;
    }
    setBusyAction(`bounty:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          amountCents,
          minTopPercentile: pct,
          network: DEFAULT_SOLANA_NETWORK,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not create bounty");
      setBountyRefreshKey((k) => k + 1);
      await refreshLists();
      flash("ok", `Bounty of $${(amountCents / 100).toFixed(2)} created. Fund escrow below.`);
    } catch (err) {
      flash("error", err?.message || "Could not create bounty.");
    } finally {
      setBusyAction("");
    }
  }

  async function settleRequestBounty(requestId) {
    setBusyAction(`settle:${requestId}`);
    try {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/settle`, {
        method: "POST",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not settle bounty");
      setBountyRefreshKey((k) => k + 1);
      await refreshLists();
      const remaining = Number(j.remainingCount || 0);
      const hasMore = Boolean(j.hasMore || remaining > 0);
      const total = Number(j.winnerCount || 0);
      if (hasMore) {
        const paid = total > 0 ? Math.max(0, total - remaining) : 0;
        setPartialSettlements((prev) => ({ ...prev, [requestId]: { paid, total, remaining } }));
        flash(
          "ok",
          `Paid ${paid}${total ? ` of ${total}` : ""} top reviewer(s). ${remaining} remaining — click "Continue / Retry Payouts" to finish.`,
        );
      } else {
        setPartialSettlements((prev) => {
          const next = { ...prev };
          delete next[requestId];
          return next;
        });
        flash("ok", `Settled bounty to ${j.winnerCount} top reviewer(s).`);
      }
    } catch (err) {
      flash("error", err?.message || "Settlement failed.");
    } finally {
      setBusyAction("");
    }
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <div className="grid-2">
        <section className="panel" style={{ marginBottom: 0 }}>
          <h2>Publish a review request</h2>
          <form onSubmit={handleCreateRequest}>
            <div className="field">
              <label htmlFor="req-video">Video</label>
              <select
                id="req-video"
                value={reqVideoId}
                onChange={(e) => setReqVideoId(e.target.value)}
              >
                <option value="">Choose uploaded video…</option>
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="req-tpl">Rubric template</label>
              <select
                id="req-tpl"
                value={templateSlug}
                onChange={(e) => setTemplateSlug(e.target.value)}
              >
                {(templates.length ? templates : [{ slug: "general", name: "General creative" }]).map(
                  (t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.name}
                    </option>
                  ),
                )}
              </select>
              {selectedTemplate?.dropoff_prompt ? (
                <span className="muted">Prompt: {selectedTemplate.dropoff_prompt}</span>
              ) : null}
            </div>
            <div className="field">
              <label>Review mode</label>
              <div className="radio-row">
                <label className="radio-option">
                  <input
                    type="radio"
                    name="reqMode"
                    checked={reviewMode === "full"}
                    onChange={() => setReviewMode("full")}
                  />
                  Full video
                </label>
                <label className="radio-option">
                  <input
                    type="radio"
                    name="reqMode"
                    checked={reviewMode === "hook"}
                    onChange={() => setReviewMode("hook")}
                  />
                  Hook only
                </label>
              </div>
            </div>
            {reviewMode === "hook" ? (
              <div className="field">
                <label htmlFor="req-hook-sec">Hook window (seconds)</label>
                <input
                  id="req-hook-sec"
                  type="number"
                  min={3}
                  max={120}
                  value={hookSeconds}
                  onChange={(e) => setHookSeconds(Number(e.target.value))}
                />
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="req-target">Target reviewer count</label>
              <input
                id="req-target"
                type="number"
                min={1}
                max={500}
                value={reviewerTarget}
                onChange={(e) => setReviewerTarget(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="req-goals">Feedback goals</label>
              <textarea
                id="req-goals"
                value={goals}
                onChange={(e) => setGoals(e.target.value)}
                placeholder="What specific questions should reviewers answer?"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={creatingReq}>
              {creatingReq ? "Publishing…" : "Publish request"}
            </button>
          </form>
        </section>

        <section className="panel" style={{ marginBottom: 0 }}>
          <h2>Launch an A/B video test</h2>
          <form onSubmit={handleCreateAb}>
            <div className="field">
              <label htmlFor="ab-title">Campaign name</label>
              <input
                id="ab-title"
                value={abTitle}
                onChange={(e) => setAbTitle(e.target.value)}
                placeholder="e.g. Hook A vs Hook B"
              />
            </div>
            <div className="field">
              <label htmlFor="ab-a">Variant A video</label>
              <select id="ab-a" value={abVideoA} onChange={(e) => setAbVideoA(e.target.value)}>
                <option value="">Choose video A…</option>
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="ab-b">Variant B video</label>
              <select id="ab-b" value={abVideoB} onChange={(e) => setAbVideoB(e.target.value)}>
                <option value="">Choose video B…</option>
                {videos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label>Test mode</label>
              <div className="radio-row">
                <label className="radio-option">
                  <input
                    type="radio"
                    name="abMode"
                    checked={abMode === "full"}
                    onChange={() => setAbMode("full")}
                  />
                  Full cut
                </label>
                <label className="radio-option">
                  <input
                    type="radio"
                    name="abMode"
                    checked={abMode === "hook"}
                    onChange={() => setAbMode("hook")}
                  />
                  Hook only ({abHookSec}s)
                </label>
              </div>
            </div>
            {abMode === "hook" ? (
              <div className="field">
                <label htmlFor="ab-hook-sec">Hook seconds</label>
                <input
                  id="ab-hook-sec"
                  type="number"
                  min={3}
                  max={120}
                  value={abHookSec}
                  onChange={(e) => setAbHookSec(Number(e.target.value))}
                />
              </div>
            ) : null}
            <div className="field">
              <label htmlFor="ab-target">Reviewers per variant</label>
              <input
                id="ab-target"
                type="number"
                min={1}
                max={500}
                value={abTarget}
                onChange={(e) => setAbTarget(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="ab-goals">Comparison brief</label>
              <textarea
                id="ab-goals"
                value={abGoals}
                onChange={(e) => setAbGoals(e.target.value)}
                placeholder="What are you testing between Cut A and Cut B?"
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={creatingAb}>
              {creatingAb ? "Launching…" : "Launch A/B test"}
            </button>
          </form>
        </section>
      </div>

      {abCampaigns.length > 0 ? (
        <section className="panel" style={{ marginBottom: 0 }}>
          <h2>My A/B campaigns ({abCampaigns.length})</h2>
          {abCampaigns.map((c) => (
            <div key={c.id} className="item-card">
              <div className="item-card__head">
                <div>
                  <strong>{c.title}</strong>
                  <p className="muted" style={{ margin: "0.2rem 0 0" }}>
                    {(c.variants || []).map((v) => `${v.label}: ${v.video_title || v.video_id}`).join(" vs ")}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  disabled={loadingAbId === c.id}
                  onClick={() => loadAbInsight(c.id)}
                >
                  {loadingAbId === c.id ? "Loading…" : "Compare results"}
                </button>
              </div>
              {abInsight?.campaign?.id === c.id ? (
                <div className="summary-grid">
                  {(abInsight.variants || []).map((v) => {
                    const isWinner = abInsight.suggestedWinner?.label === v.label;
                    return (
                      <div key={v.id} className="summary-box">
                        <div className="item-card__head" style={{ marginBottom: 4 }}>
                          <strong>Variant {v.label}</strong>
                          {isWinner ? <span className="badge badge--ok">Leading</span> : null}
                        </div>
                        <p className="muted" style={{ margin: 0 }}>
                          Avg score: <strong>{v.avgComposite ?? "—"}</strong> / 5 · {v.reviewCount} reviews
                        </p>
                        <p className="muted" style={{ margin: "0.2rem 0 0" }}>
                          Keep watching: {v.keepWatching?.yes ?? 0} yes · {v.keepWatching?.maybe ?? 0} maybe ·{" "}
                          {v.keepWatching?.no ?? 0} no
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}

      <section className="panel" style={{ marginBottom: 0 }}>
        <h2>My review requests ({myRequests.length})</h2>
        {myRequests.length === 0 ? (
          <p className="muted">No review requests yet. Publish one above.</p>
        ) : (
          myRequests.map((r) => {
            const partial = partialSettlements[r.id] || null;
            const showContinue =
              r.bounty_status === "settlement_partial" || Boolean(partial && partial.remaining > 0);
            return (
              <div key={r.id}>
                {showContinue ? (
                  <div
                    className="summary-box"
                    style={{
                      marginBottom: "0.5rem",
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: "0.5rem",
                    }}
                  >
                    <span className="muted" style={{ fontSize: "0.86rem" }}>
                      <strong>Partial settlement:</strong>{" "}
                      {partial?.total
                        ? `${partial.paid} of ${partial.total} winners paid (${partial.remaining} remaining).`
                        : "Some payouts are still pending or failed."}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busyAction === `settle:${r.id}`}
                      onClick={() => settleRequestBounty(r.id)}
                    >
                      {busyAction === `settle:${r.id}`
                        ? "Continuing payouts…"
                        : partial?.remaining
                          ? `Continue / Retry Payouts (${partial.remaining} remaining)`
                          : "Continue / Retry Payouts"}
                    </button>
                  </div>
                ) : null}
                <RequestDetailsCard
                  request={r}
                  isExpanded={expandedRequestId === r.id}
                  expandedReviews={expandedReviews}
                  readinessData={readinessData}
                  summaryData={summaryData}
                  loadingInsight={loadingInsight}
                  bountyDraft={bountyDrafts[r.id]}
                  setBountyDraft={(next) => setBountyDrafts((d) => ({ ...d, [r.id]: next }))}
                  bountyRefreshKey={bountyRefreshKey}
                  busyAction={busyAction}
                  toggleReviews={toggleReviews}
                  reloadReviews={reloadReviews}
                  copyShareUrl={copyShareUrl}
                  updateRequestStatus={updateRequestStatus}
                  deleteRequest={deleteRequest}
                  loadSummary={loadSummary}
                  postBounty={postBounty}
                  settleRequestBounty={settleRequestBounty}
                  refreshLists={refreshLists}
                  flash={flash}
                />
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
