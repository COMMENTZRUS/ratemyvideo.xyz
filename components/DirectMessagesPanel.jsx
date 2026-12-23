"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import styles from "./DirectMessagesPanel.module.css";

export function DirectMessagesPanel({
  initialPeerUserId = "",
  initialVideoId = "",
  myVideos = [],
  flash = null,
}) {
  const appliedDeepLinkRef = useRef("");
  const messagesEndRef = useRef(null);
  const [threads, setThreads] = useState([]);
  const [directory, setDirectory] = useState([]);
  const [videos, setVideos] = useState(Array.isArray(myVideos) ? myVideos : []);
  const [loading, setLoading] = useState(true);
  const [selectedThreadId, setSelectedThreadId] = useState("");
  const [activeThread, setActiveThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [loadError, setLoadError] = useState("");

  // New message / invite composer
  const [showNew, setShowNew] = useState(Boolean(initialPeerUserId || initialVideoId));
  const [peerSearch, setPeerSearch] = useState("");
  const [selectedPeerId, setSelectedPeerId] = useState(initialPeerUserId || "");
  const [newBody, setNewBody] = useState("");
  const [newInviteVideoId, setNewInviteVideoId] = useState(initialVideoId || "");
  const [newGenerateCode, setNewGenerateCode] = useState(true);
  const [starting, setStarting] = useState(false);

  // Active thread reply composer
  const [replyBody, setReplyBody] = useState("");
  const [replyInviteVideoId, setReplyInviteVideoId] = useState(initialVideoId || "");
  const [replyGenerateCode, setReplyGenerateCode] = useState(true);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState({ type: "", text: "" });
  const [copiedCode, setCopiedCode] = useState("");

  useEffect(() => {
    if (Array.isArray(myVideos) && myVideos.length > 0) {
      setVideos(myVideos);
    }
  }, [myVideos]);

  const notify = useCallback(
    (type, text) => {
      setNotice({ type, text });
      flash?.(type, text);
    },
    [flash],
  );

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [tRes, vRes] = await Promise.all([
        fetch("/api/messages/threads", { credentials: "include" }),
        myVideos.length === 0 ? fetch("/api/videos", { credentials: "include" }) : Promise.resolve(null),
      ]);
      if (tRes.ok) {
        const tj = await tRes.json();
        const nextThreads = tj.threads || [];
        setThreads(nextThreads);
        setDirectory(tj.directory || []);

        const deepLinkKey = `${initialPeerUserId}:${initialVideoId}`;
        const shouldApplyDeepLink = Boolean(
          (initialPeerUserId || initialVideoId) && appliedDeepLinkRef.current !== deepLinkKey,
        );

        if (shouldApplyDeepLink) {
          appliedDeepLinkRef.current = deepLinkKey;
          if (initialPeerUserId) {
            const existing = nextThreads.find((t) => t.peerUserId === initialPeerUserId);
            if (existing) {
              setSelectedThreadId(existing.id);
              setShowNew(false);
              if (initialVideoId) {
                setReplyInviteVideoId(initialVideoId);
              }
            } else {
              setSelectedPeerId(initialPeerUserId);
              if (initialVideoId) {
                setNewInviteVideoId(initialVideoId);
              }
              setShowNew(true);
            }
          } else if (initialVideoId) {
            setNewInviteVideoId(initialVideoId);
            setShowNew(true);
            if (nextThreads.length > 0) {
              setSelectedThreadId((curr) => curr || nextThreads[0].id);
            }
          }
        } else if (nextThreads.length > 0) {
          setSelectedThreadId((curr) => curr || nextThreads[0].id);
        }
      } else {
        const errJson = await tRes.json().catch(() => ({}));
        setLoadError(errJson.error || "Could not load your conversations. Please try refreshing.");
      }
      if (vRes && vRes.ok) {
        const vj = await vRes.json();
        setVideos(vj.videos || []);
      }
    } catch (err) {
      setLoadError(err?.message || "Could not load your conversations. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [initialPeerUserId, initialVideoId, myVideos.length]);

  useEffect(() => {
    void loadInbox();
  }, [loadInbox]);

  const loadMessages = useCallback(async (threadId) => {
    if (!threadId) {
      setActiveThread(null);
      setMessages([]);
      return;
    }
    setLoadingMsgs(true);
    setLoadError("");
    try {
      const res = await fetch(`/api/messages/threads/${encodeURIComponent(threadId)}`, {
        credentials: "include",
      });
      if (res.ok) {
        const j = await res.json();
        setActiveThread(j.thread || null);
        setMessages(j.messages || []);
      } else {
        const errJson = await res.json().catch(() => ({}));
        setLoadError(errJson.error || "Could not load messages for this conversation.");
      }
    } catch (err) {
      setLoadError(err?.message || "Could not load messages for this conversation.");
    } finally {
      setLoadingMsgs(false);
    }
  }, []);

  useEffect(() => {
    if (selectedThreadId) {
      void loadMessages(selectedThreadId);
    }
  }, [selectedThreadId, loadMessages]);

  useEffect(() => {
    if (messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages.length, selectedThreadId]);

  const filteredDirectory = useMemo(() => {
    const q = peerSearch.trim().toLowerCase();
    if (!q) return directory;
    return directory.filter(
      (u) =>
        u.handle.toLowerCase().includes(q) ||
        u.userId.toLowerCase().includes(q) ||
        (u.specialties || "").toLowerCase().includes(q),
    );
  }, [directory, peerSearch]);

  async function handleStartThread(e) {
    e.preventDefault();
    if (!selectedPeerId.trim()) {
      notify("error", "Choose a user to message.");
      return;
    }
    if (!newBody.trim() && !newInviteVideoId) {
      notify("error", "Write a message or attach a video invite.");
      return;
    }
    setStarting(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch("/api/messages/threads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          peerUserId: selectedPeerId.trim(),
          body: newBody.trim(),
          inviteVideoId: newInviteVideoId,
          generateOneTimeCode: Boolean(newInviteVideoId && newGenerateCode),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify("error", j.error || "Could not send message.");
        return;
      }
      setNewBody("");
      setNewInviteVideoId("");
      setShowNew(false);
      await loadInbox();
      if (j.threadId) {
        setSelectedThreadId(j.threadId);
        await loadMessages(j.threadId);
      }
      notify(
        "ok",
        j.message?.invite?.accessCode
          ? `Message & one-time invite code (${j.message.invite.accessCode}) sent!`
          : "Direct message sent.",
      );
    } catch (err) {
      notify("error", err?.message || "Could not send message.");
    } finally {
      setStarting(false);
    }
  }

  async function handleSendReply(e) {
    e.preventDefault();
    if (!selectedThreadId) return;
    if (!replyBody.trim() && !replyInviteVideoId) {
      notify("error", "Type a message or attach a video invite.");
      return;
    }
    setSending(true);
    setNotice({ type: "", text: "" });
    try {
      const res = await fetch(`/api/messages/threads/${encodeURIComponent(selectedThreadId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          body: replyBody.trim(),
          inviteVideoId: replyInviteVideoId,
          generateOneTimeCode: Boolean(replyInviteVideoId && replyGenerateCode),
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify("error", j.error || "Could not send reply.");
        return;
      }
      setReplyBody("");
      setReplyInviteVideoId("");
      if (j.message) {
        setMessages((prev) => [...prev, j.message]);
      }
      void loadInbox();
      if (j.message?.invite?.accessCode) {
        notify("ok", `Sent private invite with one-time code ${j.message.invite.accessCode}`);
      }
    } catch (err) {
      notify("error", err?.message || "Could not send reply.");
    } finally {
      setSending(false);
    }
  }

  async function copyCode(code) {
    if (!code || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((c) => (c === code ? "" : c)), 1800);
    } catch {
      // ignore
    }
  }

  return (
    <section className="panel" style={{ marginBottom: 0 }}>
      <div className="item-card__head" style={{ marginBottom: "0.75rem" }}>
        <div>
          <h2 style={{ margin: 0 }}>Direct Messages &amp; Private Invites</h2>
          <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.86rem" }}>
            Message reviewers after a campaign or invite anyone privately with a unique one-time access code.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowNew((v) => !v)}
        >
          {showNew ? "Close composer" : "+ New Message / Invite"}
        </button>
      </div>

      {loadError ? (
        <p className="msg error" role="alert" style={{ marginBottom: "0.85rem" }}>
          {loadError}
        </p>
      ) : null}

      {notice.text ? (
        <p
          className={notice.type === "error" ? "msg error" : "msg ok"}
          role={notice.type === "error" ? "alert" : "status"}
          style={{ marginBottom: "0.85rem" }}
        >
          {notice.text}
        </p>
      ) : null}

      {showNew ? (
        <form
          onSubmit={handleStartThread}
          className={styles.dmCard}
          style={{ marginBottom: "1rem", background: "#f7fbff" }}
        >
          <h3 className={styles.dmCardTitle} style={{ marginBottom: "0.65rem" }}>
            Start a conversation or send a private video invite
          </h3>
          <div className="field">
            <label htmlFor="dm-peer-search">Find user or reviewer</label>
            <input
              id="dm-peer-search"
              type="text"
              value={peerSearch}
              onChange={(e) => setPeerSearch(e.target.value)}
              placeholder="Filter by handle or specialty…"
            />
          </div>
          <div className="field">
            <label htmlFor="dm-peer-select">Recipient</label>
            <select
              id="dm-peer-select"
              className={styles.dmSelect}
              style={{ width: "100%" }}
              value={selectedPeerId}
              onChange={(e) => setSelectedPeerId(e.target.value)}
              required
            >
              <option value="">Select a community member…</option>
              {selectedPeerId && !filteredDirectory.some((u) => u.userId === selectedPeerId) ? (
                <option value={selectedPeerId}>{selectedPeerId} (direct user)</option>
              ) : null}
              {filteredDirectory.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.handle}
                  {u.reviewedMyVideo ? " ★ reviewed your video" : ""}
                  {u.specialties ? ` — ${u.specialties.slice(0, 48)}` : ""}
                </option>
              ))}
            </select>
          </div>

          {videos.length > 0 ? (
            <div className={styles.dmInviteControls} style={{ marginBottom: "0.75rem" }}>
              <select
                aria-label="Attach video invite"
                className={styles.dmSelect}
                value={newInviteVideoId}
                onChange={(e) => setNewInviteVideoId(e.target.value)}
              >
                <option value="">Optional: attach a video invite…</option>
                {videos.map((v) => {
                  const isPriv =
                    (v.visibility || (v.is_public || v.isPublic ? "public" : "private")) === "private";
                  return (
                    <option key={v.id} value={v.id}>
                      {isPriv ? "🔒 [Private] " : "🌐 [Public] "}
                      {v.title}
                    </option>
                  );
                })}
              </select>
              {newInviteVideoId ? (
                <label className={styles.dmCheck}>
                  <input
                    type="checkbox"
                    checked={newGenerateCode}
                    onChange={(e) => setNewGenerateCode(e.target.checked)}
                  />
                  Generate unique one-time access code
                </label>
              ) : null}
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="dm-new-body">Message</label>
            <textarea
              id="dm-new-body"
              rows={3}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder="Thanks for your feedback! Want to review my next private cut?"
            />
          </div>
          <div className="cta-row">
            <button type="submit" className="btn btn-primary btn-sm" disabled={starting}>
              {starting ? "Sending…" : newInviteVideoId ? "Send Message & Invite" : "Send Message"}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowNew(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      <div className={styles.dmWrap}>
        {/* Thread list */}
        <div className={styles.dmSidebar}>
          <div className={styles.dmCard}>
            <div className={styles.dmCardHead}>
              <h3 className={styles.dmCardTitle}>Conversations ({threads.length})</h3>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                onClick={() => void loadInbox()}
                disabled={loading}
              >
                ↻
              </button>
            </div>
            {loading ? (
              <p className="muted" style={{ fontSize: "0.84rem" }}>Loading inbox…</p>
            ) : threads.length === 0 ? (
              <p className="muted" style={{ fontSize: "0.84rem", margin: 0 }}>
                No conversations yet. Click <strong>+ New Message / Invite</strong> to reach out to a reviewer or creator.
              </p>
            ) : (
              <div className={styles.dmThreadList}>
                {threads.map((t) => {
                  const isActive = t.id === selectedThreadId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`${styles.dmThreadBtn} ${isActive ? styles.dmThreadActive : ""}`}
                      onClick={() => setSelectedThreadId(t.id)}
                    >
                      <div className={styles.dmThreadPeer}>
                        <span>{t.peerHandle}</span>
                        <span style={{ fontSize: "0.72rem", fontWeight: 600, color: "#587689" }}>
                          {t.messageCount}
                        </span>
                      </div>
                      <p className={styles.dmThreadPreview}>{t.lastMessage || "Open conversation"}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Active thread */}
        <div className={`${styles.dmCard} ${styles.dmConversation}`}>
          {!selectedThreadId ? (
            <div className={styles.dmEmpty}>
              Select a conversation on the left or click <strong>+ New Message / Invite</strong> to send a direct message or private one-time video invite.
            </div>
          ) : (
            <>
              <div className={styles.dmCardHead} style={{ borderBottom: "1px solid rgba(14,132,204,0.14)", paddingBottom: "0.55rem" }}>
                <h3 className={styles.dmCardTitle}>
                  Chat with {activeThread?.peerHandle || "member"}
                </h3>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => void loadMessages(selectedThreadId)}
                  disabled={loadingMsgs}
                >
                  {loadingMsgs ? "Refreshing…" : "Refresh"}
                </button>
              </div>

              <div className={styles.dmMessages}>
                {loadingMsgs && messages.length === 0 ? (
                  <p className="muted" style={{ fontSize: "0.84rem" }}>Loading messages…</p>
                ) : messages.length === 0 ? (
                  <div className={styles.dmEmpty}>No messages yet. Say hello or invite them to review a private video below!</div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`${styles.dmBubble} ${m.isMine ? styles.dmBubbleMine : styles.dmBubblePeer}`}
                    >
                      <div className={styles.dmBubbleMeta}>
                        <strong>{m.isMine ? "You" : m.fromHandle}</strong>
                        <span>
                          {m.createdAt ? new Date(m.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}
                        </span>
                      </div>
                      <div style={{ whiteSpace: "pre-wrap" }}>{m.body}</div>
                      {m.invite ? (
                        <div className={styles.dmInviteBox}>
                          <div className={styles.dmInviteTitle}>
                            {m.invite.accessCode ? "🔑 Private Video Invite" : "🎬 Video Invite"}: {m.invite.title}
                          </div>
                          {m.invite.accessCode ? (
                            <div style={{ display: "flex", alignItems: "center", gap: "0.45rem", flexWrap: "wrap" }}>
                              <span className={styles.dmInviteCode}>{m.invite.accessCode}</span>
                              <button
                                type="button"
                                className="btn btn-sm btn-secondary"
                                onClick={() => copyCode(m.invite.accessCode)}
                              >
                                {copiedCode === m.invite.accessCode ? "Copied ✓" : "Copy code"}
                              </button>
                            </div>
                          ) : null}
                          <div>
                            <Link href={m.invite.path} className="btn btn-sm btn-primary">
                              {m.invite.accessCode ? "Open & Unlock Private Video →" : "Open Video →"}
                            </Link>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
                <div ref={messagesEndRef} />
              </div>

              <form onSubmit={handleSendReply} className={styles.dmComposer}>
                {videos.length > 0 ? (
                  <div className={styles.dmInviteControls}>
                    <select
                      aria-label="Attach private video invite"
                      className={styles.dmSelect}
                      value={replyInviteVideoId}
                      onChange={(e) => setReplyInviteVideoId(e.target.value)}
                    >
                      <option value="">Optional: invite to a video…</option>
                      {videos.map((v) => {
                        const isPriv =
                          (v.visibility || (v.is_public || v.isPublic ? "public" : "private")) === "private";
                        return (
                          <option key={v.id} value={v.id}>
                            {isPriv ? "🔒 [Private] " : "🌐 [Public] "}
                            {v.title}
                          </option>
                        );
                      })}
                    </select>
                    {replyInviteVideoId ? (
                      <label className={styles.dmCheck}>
                        <input
                          type="checkbox"
                          checked={replyGenerateCode}
                          onChange={(e) => setReplyGenerateCode(e.target.checked)}
                        />
                        Include one-time access code
                      </label>
                    ) : null}
                  </div>
                ) : null}

                <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-end", flexWrap: "wrap" }}>
                  <input
                    type="text"
                    aria-label="Write a direct message"
                    style={{ flex: 1, minWidth: 200 }}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Write a direct message…"
                    maxLength={4000}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={sending}>
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
