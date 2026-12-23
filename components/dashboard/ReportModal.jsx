"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export function ReportModal({ reportTarget, onClose, flash }) {
  const [reportReason, setReportReason] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);
  const textareaRef = useRef(null);
  const previousFocusRef = useRef(null);
  const isOpen = Boolean(reportTarget);

  const handleClose = useCallback(() => {
    if (submittingReport) return;
    setReportReason("");
    onClose?.();
  }, [submittingReport, onClose]);

  useEffect(() => {
    if (!isOpen || typeof document === "undefined") return undefined;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === "function" && prev.isConnected) {
        prev.focus();
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return undefined;
    function onKey(e) {
      if (e.key === "Escape" && !submittingReport) {
        e.preventDefault();
        handleClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, submittingReport, handleClose]);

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
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="modal-card">
        <h2 id="report-modal-title">Report content</h2>
        <p className="muted">Flagging: {reportTarget.label}</p>
        <form onSubmit={handleSubmitReport}>
          <div className="field">
            <label htmlFor="report-reason">Reason</label>
            <textarea
              ref={textareaRef}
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
              disabled={submittingReport}
              onClick={handleClose}
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
