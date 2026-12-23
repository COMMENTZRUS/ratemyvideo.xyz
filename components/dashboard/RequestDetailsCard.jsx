"use client";

import Link from "next/link";
import { ProtocolThread } from "@/components/ProtocolThread";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import { reviewRequestThreadTarget } from "@/lib/commentProtocol/target";
import { SCORE_DIMS } from "@/components/dashboard/dashboardConstants";

export function RequestDetailsCard({
  request: r,
  isExpanded,
  expandedReviews,
  readinessData,
  summaryData,
  loadingInsight,
  bountyDraft,
  setBountyDraft,
  bountyRefreshKey,
  busyAction,
  toggleReviews,
  reloadReviews,
  copyShareUrl,
  updateRequestStatus,
  deleteRequest,
  loadSummary,
  postBounty,
  settleRequestBounty,
  refreshLists,
  flash,
}) {
  const isOpen = r.status === "open";
  const draft = bountyDraft || { dollars: 25, pct: 20 };

  return (
    <div className="item-card">
      <div className="item-card__head">
        <div>
          <strong>{r.video_title || r.video_id}</strong>{" "}
          <span className={isOpen ? "badge badge--ok" : "badge badge--muted"}>{r.status}</span>{" "}
          <span className="badge">
            {r.review_mode === "hook" ? `Hook ${r.hook_seconds}s` : "Full video"}
          </span>{" "}
          <span className="badge">
            {r.review_count ?? 0} / {r.reviewer_target ?? 10} reviews
          </span>
          {r.bounty_amount_cents ? (
            <>
              {" "}
              <span className="badge badge--warn">
                Bounty ${(Number(r.bounty_amount_cents) / 100).toFixed(2)} ({r.bounty_status})
              </span>
            </>
          ) : null}
          {r.goals ? (
            <p className="muted" style={{ margin: "0.3rem 0 0" }}>
              {r.goals}
            </p>
          ) : null}
        </div>
        <div className="cta-row">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => toggleReviews(r.id)}
          >
            {isExpanded ? "Hide details" : "Reviews & Bounties"}
          </button>
          <Link
            href={`/review-requests/${encodeURIComponent(r.id)}`}
            className="btn btn-sm btn-secondary"
          >
            Public link
          </Link>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() =>
              copyShareUrl(
                reviewRequestThreadTarget(r.id).id,
                "Review share link (with embedded comments)",
              )
            }
          >
            Copy link
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={busyAction === `status:${r.id}`}
            onClick={() => updateRequestStatus(r.id, isOpen ? "closed" : "open")}
          >
            {isOpen ? "Close" : "Reopen"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={busyAction === `delreq:${r.id}`}
            onClick={() => deleteRequest(r.id)}
          >
            Delete
          </button>
        </div>
      </div>

      {isExpanded ? (
        <div
          style={{
            marginTop: "0.85rem",
            paddingTop: "0.85rem",
            borderTop: "1px dashed rgba(112,155,180,0.3)",
          }}
        >
          <div className="cta-row" style={{ marginBottom: "0.75rem" }}>
            {readinessData ? (
              <span className="badge badge--ok">
                Readiness:{" "}
                {readinessData.score !== null ? `${readinessData.score}/100` : "Needs scored reviews"}{" "}
                ({readinessData.label})
              </span>
            ) : null}
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              disabled={loadingInsight === `sum:${r.id}` || expandedReviews.length === 0}
              onClick={() => loadSummary(r.id)}
            >
              {loadingInsight === `sum:${r.id}` ? "Summarizing…" : "AI Summary"}
            </button>
            {expandedReviews.length > 0 ? (
              <a
                className="btn btn-sm btn-secondary"
                href={`/api/review-requests/${encodeURIComponent(r.id)}/export/premiere`}
              >
                Export Premiere CSV
              </a>
            ) : null}
          </div>

          {readinessData?.recommendation ? (
            <p className="muted" style={{ marginTop: 0 }}>
              {readinessData.recommendation}
            </p>
          ) : null}

          {summaryData?.requestId === r.id && summaryData.summary ? (
            <div className="summary-grid" style={{ marginBottom: "0.85rem" }}>
              <div className="summary-box">
                <strong>Top strengths</strong>
                {summaryData.summary.topStrengths?.length ? (
                  <ul>
                    {summaryData.summary.topStrengths.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">None highlighted yet.</p>
                )}
              </div>
              <div className="summary-box">
                <strong>Top issues</strong>
                {summaryData.summary.topIssues?.length ? (
                  <ul>
                    {summaryData.summary.topIssues.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">No critical issues flagged.</p>
                )}
              </div>
              <div className="summary-box">
                <strong>Suggested edits</strong>
                <ul>
                  {(summaryData.summary.suggestedEdits || []).map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="summary-box" style={{ marginBottom: "0.85rem" }}>
            <strong>Solana reviewer bounty</strong>
            <div className="grid-2" style={{ marginTop: "0.45rem" }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor={`bty-usd-${r.id}`}>Bounty pool (USD)</label>
                <input
                  id={`bty-usd-${r.id}`}
                  type="number"
                  min={1}
                  step={1}
                  value={draft.dollars}
                  onChange={(e) => setBountyDraft({ ...draft, dollars: Number(e.target.value) })}
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor={`bty-pct-${r.id}`}>Top reviewer % rewarded</label>
                <input
                  id={`bty-pct-${r.id}`}
                  type="number"
                  min={1}
                  max={100}
                  value={draft.pct}
                  onChange={(e) => setBountyDraft({ ...draft, pct: Number(e.target.value) })}
                />
              </div>
            </div>
            <div className="cta-row" style={{ marginTop: "0.55rem" }}>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                disabled={busyAction === `bounty:${r.id}`}
                onClick={() => postBounty(r.id)}
              >
                {busyAction === `bounty:${r.id}` ? "Saving…" : "Set bounty"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busyAction === `settle:${r.id}` || expandedReviews.length === 0}
                onClick={() => settleRequestBounty(r.id)}
              >
                {busyAction === `settle:${r.id}` ? "Settling…" : "Settle bounty to winners"}
              </button>
            </div>
            <SolanaFundButton
              requestId={r.id}
              refreshKey={bountyRefreshKey}
              onFunded={() => void refreshLists()}
              flash={flash}
            />
          </div>

          <h3 style={{ fontSize: "0.95rem" }}>
            Structured reviews ({expandedReviews.length})
          </h3>
          {expandedReviews.length === 0 ? (
            <p className="muted">No reviews submitted yet.</p>
          ) : (
            expandedReviews.map((rev) => (
              <div key={rev.id} className="item-card" style={{ background: "#fff" }}>
                <div className="item-card__head">
                  <span className="muted">
                    <strong>{rev.reviewer_handle || "reviewer"}</strong>
                    {rev.keep_watching ? ` · Keep watching: ${rev.keep_watching}` : ""}
                  </span>
                  <span className="muted">
                    {rev.created_at ? new Date(rev.created_at).toLocaleDateString() : ""}
                  </span>
                </div>
                {rev.scores ? (
                  <div className="score-pills">
                    {SCORE_DIMS.map((d) =>
                      rev.scores[d.key] ? (
                        <span key={d.key} className="badge">
                          {d.key}: {rev.scores[d.key]}/5
                        </span>
                      ) : null,
                    )}
                  </div>
                ) : null}
                <p style={{ margin: "0.35rem 0 0", whiteSpace: "pre-wrap" }}>{rev.body}</p>
                {Array.isArray(rev.timestamps) && rev.timestamps.length > 0 ? (
                  <div className="score-pills" style={{ marginTop: "0.45rem" }}>
                    {rev.timestamps.map((t, ti) => {
                      const mm = Math.floor((t.seconds || 0) / 60);
                      const ss = String((t.seconds || 0) % 60).padStart(2, "0");
                      return (
                        <span key={ti} className="badge badge--warn">
                          {mm}:{ss} — {t.note}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))
          )}

          <details style={{ marginTop: "0.75rem" }}>
            <summary>Comment Protocol discussion thread</summary>
            <div style={{ marginTop: "0.5rem" }}>
              <ProtocolThread
                requestId={r.id}
                reviews={expandedReviews}
                allowInteract
                onProofSynced={() => void (reloadReviews ? reloadReviews(r.id) : null)}
              />
            </div>
          </details>
        </div>
      ) : null}
    </div>
  );
}
