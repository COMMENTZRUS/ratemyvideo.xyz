"use client";

import { useState } from "react";

export function ReportModal({ reportTarget, onClose, flash }) {
  const [reportReason, setReportReason] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  if (!reportTarget) return null;

  async function handleSubmitReport(e) {
    e.preventDefault();
    if (reportReason.trim().length < 3) {
      flash("error", "Enter a brief reason (at least 3 characters).");
      return;
    }
    setSubmittingReport(true);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          targetType: reportTarget.targetType,
          targetId: reportTarget.targetId,
          reason: reportReason.trim(),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Could not submit report");
      setReportReason("");
      onClose();
      flash("ok", "Report submitted to moderation.");
    } catch (err) {
      flash("error", err?.message || "Report failed.");
    } finally {
      setSubmittingReport(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-modal-title"
    >
      <div className="modal-card">
        <h2 id="report-modal-title">Report content</h2>
        <p className="muted">Flagging: {reportTarget.label}</p>
        <form onSubmit={handleSubmitReport}>
          <div className="field">
            <label htmlFor="report-reason">Reason</label>
            <textarea
              id="report-reason"
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Describe the policy issue (spam, copyright, unsafe content, etc.)…"
            />
          </div>
          <div className="cta-row">
            <button type="submit" className="btn btn-danger" disabled={submittingReport}>
              {submittingReport ? "Submitting…" : "Submit report"}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setReportReason("");
                onClose();
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
