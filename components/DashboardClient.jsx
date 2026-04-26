"use client";

import { useCallback, useEffect, useState } from "react";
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

function pickVideoUrl(row) {
  return row.video_blob_url || row.blob_url || row.blobUrl || "";
}

export function DashboardClient() {
  if (!(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim()) {
    return (
      <div className="dashboard">
        <p>Set NEXT_PUBLIC_PRIVY_APP_ID to use the dashboard with Privy.</p>
        <Link href="/">Home</Link>
      </div>
    );
  }
  return <DashboardInner />;
}

function DashboardInner() {
  const privy = usePrivy();
  const [sessionUser, setSessionUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState({ type: "", text: "" });

  const [videos, setVideos] = useState([]);
  const [myRequests, setMyRequests] = useState([]);
  const [openRequests, setOpenRequests] = useState([]);

  const [file, setFile] = useState(null);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploading, setUploading] = useState(false);

  const [reqVideoId, setReqVideoId] = useState("");
  const [goals, setGoals] = useState("");
  const [reviewerTarget, setReviewerTarget] = useState(10);
  const [submittingReq, setSubmittingReq] = useState(false);

  const [reviewBodies, setReviewBodies] = useState({});
  const [submittingReviewId, setSubmittingReviewId] = useState("");
  const [expandedRequestId, setExpandedRequestId] = useState("");
  const [expandedReviews, setExpandedReviews] = useState([]);

  const flash = useCallback((type, text) => {
    setMsg({ type, text });
    if (text) {
      setTimeout(() => setMsg({ type: "", text: "" }), 6000);
    }
  }, []);

  const loadSession = useCallback(async () => {
    const res = await fetch("/api/session", { credentials: "include" });
    if (!res.ok) {
      setSessionUser(null);
      return null;
    }
    const data = await res.json();
    setSessionUser(data.user);
    return data.user;
  }, []);

  const refreshLists = useCallback(async () => {
    const u = await loadSession();
    if (!u) {
      setVideos([]);
      setMyRequests([]);
      setOpenRequests([]);
      return;
    }
    const [vRes, mineRes, openRes] = await Promise.all([
      fetch("/api/videos", { credentials: "include" }),
      fetch("/api/review-requests?scope=mine", { credentials: "include" }),
      fetch("/api/review-requests?scope=open", { credentials: "include" }),
    ]);
    if (vRes.ok) {
      const j = await vRes.json();
      setVideos(j.videos || []);
    }
    if (mineRes.ok) {
      const j = await mineRes.json();
      setMyRequests(j.requests || []);
    }
    if (openRes.ok) {
      const j = await openRes.json();
      setOpenRequests(j.requests || []);
    }
  }, [loadSession]);

  useEffect(() => {
    (async () => {
      setLoading(true);
      await loadSession();
      setLoading(false);
    })();
  }, [loadSession]);

  useEffect(() => {
    if (sessionUser) {
      refreshLists();
    }
  }, [sessionUser, refreshLists]);

  async function connectServerSession() {
    flash("", "");
    if (!privy.authenticated) {
      await privy.login();
    }
    const u = privy.user;
    if (!u?.id) {
      flash("error", "Privy did not return a user.");
      return;
    }
    const accessToken = (await privy.getAccessToken?.()) || "";
    await createServerSession({
      privyUserId: u.id,
      email: u.email?.address ?? "",
      wallet: u.wallet?.address ?? "",
      accessToken,
    });
    await loadSession();
    await refreshLists();
    flash("ok", "Connected. You can upload and create review requests.");
  }

  async function logout() {
    await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
    await privy.logout?.();
    setSessionUser(null);
    setVideos([]);
    setMyRequests([]);
    setOpenRequests([]);
  }

  async function runUpload(e) {
    e.preventDefault();
    if (!sessionUser) {
      flash("error", "Connect your session first.");
      return;
    }
    if (!file) {
      flash("error", "Choose a video file.");
      return;
    }
    if (!uploadTitle.trim()) {
      flash("error", "Title is required.");
      return;
    }
    setUploading(true);
    flash("", "");
    try {
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ filename: file.name }),
      });
      if (!signRes.ok) throw new Error("Sign failed");
      const sign = await signRes.json();
      const maxB = Number(sign.maxBytes || 0);
      if (maxB > 0 && file.size > maxB) {
        throw new Error(`File exceeds limit (${Math.round(maxB / (1024 * 1024))} MB).`);
      }
      let blobUrl = "";
      if (sign.provider === "vercel-blob" && sign.clientToken) {
        const { upload } = await import("@vercel/blob/client");
        const uploaded = await upload(sign.storageKey, file, {
          access: "public",
          token: sign.clientToken,
        });
        blobUrl = uploaded.url;
      } else {
        flash("error", sign.note || "Blob token not configured; cannot upload binary.");
        setUploading(false);
        return;
      }
      const vRes = await fetch("/api/videos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          storageKey: sign.storageKey,
          blobUrl,
          title: uploadTitle.trim(),
          description: uploadDesc.trim(),
        }),
      });
      if (!vRes.ok) throw new Error("Saving video failed");
      setFile(null);
      setUploadTitle("");
      setUploadDesc("");
      await refreshLists();
      flash("ok", "Video saved.");
    } catch (err) {
      flash("error", err?.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  }

  async function createRequest(e) {
    e.preventDefault();
    if (!reqVideoId) {
      flash("error", "Pick a video for this request.");
      return;
    }
    setSubmittingReq(true);
    flash("", "");
    try {
      const res = await fetch("/api/review-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          videoId: reqVideoId,
          goals: goals.trim(),
          reviewerTarget: Number(reviewerTarget) || 10,
        }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || "Request failed");
      }
      setGoals("");
      await refreshLists();
      flash("ok", "Review request published.");
    } catch (err) {
      flash("error", err?.message || "Could not create request");
    } finally {
      setSubmittingReq(false);
    }
  }

  async function submitReview(requestId) {
    const body = (reviewBodies[requestId] || "").trim();
    if (body.length < 10) {
      flash("error", "Review must be at least 10 characters.");
      return;
    }
    setSubmittingReviewId(requestId);
    flash("", "");
    try {
      const res = await fetch(`/api/review-requests/${requestId}/reviews`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ body }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Submit failed");
      setReviewBodies((prev) => ({ ...prev, [requestId]: "" }));
      await refreshLists();
      flash("ok", `Review submitted (${j.reviewCount} total).`);
    } catch (err) {
      flash("error", err?.message || "Could not submit review");
    } finally {
      setSubmittingReviewId("");
    }
  }

  async function reportOpenRequest(requestId) {
    const reason = window.prompt("Report this review request (min 3 chars)", "policy or safety concern");
    if (!reason || reason.length < 3) return;
    flash("", "");
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ targetType: "review_request", targetId: requestId, reason }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Report failed");
      flash("ok", "Report submitted.");
    } catch (e) {
      flash("error", e?.message || "Could not submit report");
    }
  }

  async function toggleReviews(requestId) {
    if (expandedRequestId === requestId) {
      setExpandedRequestId("");
      setExpandedReviews([]);
      return;
    }
    const res = await fetch(`/api/review-requests/${requestId}/reviews`, { credentials: "include" });
    if (!res.ok) {
      flash("error", "Could not load reviews.");
      return;
    }
    const data = await res.json();
    setExpandedRequestId(requestId);
    setExpandedReviews(data.reviews || []);
  }

  if (loading) {
    return (
      <div className="dashboard">
        <p className="muted">Loading…</p>
      </div>
    );
  }

  return (
    <div className="dashboard">
      <nav className="nav-top" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
        <Link href="/">← Marketing</Link>
        <Link href="/dashboard">Dashboard</Link>
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/admin">Admin</Link>
      </nav>

      <h1>Creator &amp; reviewer hub</h1>

      {msg.text ? <p className={`msg ${msg.type}`}>{msg.text}</p> : null}

      <section className="panel">
        <h2>1. Session</h2>
        {!sessionUser ? (
          <div>
            <p className="muted">Sign in with Privy, then mint a server session cookie for API calls.</p>
            <button type="button" className="btn btn-primary" onClick={connectServerSession}>
              {privy.authenticated ? "Create server session" : "Login with Privy"}
            </button>
          </div>
        ) : (
          <div>
            <p>
              Logged in as <strong>{sessionUser.email || sessionUser.privyUserId}</strong>
            </p>
            <button type="button" className="btn btn-secondary" onClick={logout}>
              Logout
            </button>
          </div>
        )}
      </section>

      {sessionUser ? (
        <>
          <section className="panel">
            <h2>2. Upload video (Vercel Blob)</h2>
            <p className="muted">Requires BLOB_READ_WRITE_TOKEN on the project.</p>
            <form onSubmit={runUpload}>
              <div className="field">
                <label htmlFor="vf">Video file</label>
                <input
                  id="vf"
                  type="file"
                  accept=".mp4,.webm,.mov,.mkv,video/*"
                  onChange={(ev) => setFile(ev.target.files?.[0] || null)}
                />
              </div>
              <div className="field">
                <label htmlFor="vt">Title</label>
                <input id="vt" value={uploadTitle} onChange={(e) => setUploadTitle(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="vd">Description</label>
                <textarea id="vd" value={uploadDesc} onChange={(e) => setUploadDesc(e.target.value)} />
              </div>
              <button className="btn btn-primary" type="submit" disabled={uploading}>
                {uploading ? "Uploading…" : "Upload & save"}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>3. Request reviewers</h2>
            <form onSubmit={createRequest}>
              <div className="field">
                <label htmlFor="rv">Video</label>
                <select id="rv" value={reqVideoId} onChange={(e) => setReqVideoId(e.target.value)}>
                  <option value="">Select a saved video</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="goals">Goals / prompt for reviewers</label>
                <textarea
                  id="goals"
                  value={goals}
                  onChange={(e) => setGoals(e.target.value)}
                  placeholder="e.g. Focus on hook in first 5s, pacing in act 2, and audio clarity."
                />
              </div>
              <div className="field">
                <label htmlFor="rt">Reviewer target (auto-closes at this count)</label>
                <input
                  id="rt"
                  type="number"
                  min={1}
                  max={500}
                  value={reviewerTarget}
                  onChange={(e) => setReviewerTarget(e.target.value)}
                />
              </div>
              <button className="btn btn-primary" type="submit" disabled={submittingReq}>
                {submittingReq ? "Publishing…" : "Publish review request"}
              </button>
            </form>
          </section>

          <section className="panel">
            <h2>4. Your review requests</h2>
            {myRequests.length === 0 ? (
              <p className="muted">None yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Video</th>
                      <th>Status</th>
                      <th>Progress</th>
                      <th>Goals</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {myRequests.map((r) => (
                      <tr key={r.id}>
                        <td>{r.video_title}</td>
                        <td>{r.status}</td>
                        <td>
                          {r.review_count ?? 0} / {r.reviewer_target ?? r.reviewerTarget}
                        </td>
                        <td style={{ maxWidth: 220 }}>{r.goals}</td>
                        <td>
                          <button type="button" className="btn btn-secondary" onClick={() => toggleReviews(r.id)}>
                            {expandedRequestId === r.id ? "Hide reviews" : "View reviews"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {expandedRequestId ? (
                  <div style={{ marginTop: "0.75rem" }}>
                    <h3 style={{ fontSize: "0.95rem" }}>Reviews</h3>
                    {expandedReviews.length === 0 ? (
                      <p className="muted">No reviews yet.</p>
                    ) : (
                      <ul>
                        {expandedReviews.map((rev) => (
                          <li key={rev.id} style={{ marginBottom: "0.6rem" }}>
                            <span className="muted">{rev.reviewer_email || rev.reviewer_user_id}</span>
                            <div>{rev.body}</div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </section>

          <section className="panel">
            <h2>5. Open requests (review others)</h2>
            {openRequests.length === 0 ? (
              <p className="muted">No open requests from other users.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Video</th>
                      <th>Watch</th>
                      <th>Goals</th>
                      <th>Progress</th>
                      <th>Your review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {openRequests.map((r) => {
                      const url = pickVideoUrl(r);
                      return (
                        <tr key={r.id}>
                          <td>{r.video_title}</td>
                          <td>
                            {url ? (
                              <a href={url} target="_blank" rel="noreferrer">
                                Open
                              </a>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                          <td style={{ maxWidth: 200 }}>{r.goals}</td>
                          <td>
                            {r.review_count ?? 0} / {r.reviewer_target ?? r.reviewerTarget}
                          </td>
                          <td>
                            <textarea
                              style={{ minHeight: 72, width: "100%", maxWidth: 320 }}
                              value={reviewBodies[r.id] || ""}
                              onChange={(e) =>
                                setReviewBodies((prev) => ({
                                  ...prev,
                                  [r.id]: e.target.value,
                                }))
                              }
                              placeholder="At least 10 characters…"
                            />
                            <button
                              type="button"
                              className="btn btn-primary"
                              style={{ marginTop: 6 }}
                              disabled={submittingReviewId === r.id}
                              onClick={() => submitReview(r.id)}
                            >
                              {submittingReviewId === r.id ? "Sending…" : "Submit review"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ marginTop: 6, marginLeft: 6 }}
                              onClick={() => reportOpenRequest(r.id)}
                            >
                              Report request
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
