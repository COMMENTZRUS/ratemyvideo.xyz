"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { SiteHeader } from "@/components/SiteHeader";
import { DirectMessagesPanel } from "@/components/DirectMessagesPanel";
import { useSession } from "@/components/SessionContext";
import { clearStalePrivyStorage, useAuthMode } from "@/components/AuthModeContext";
import {
  clearWatchdogPosts,
  clearWebDelegatedSession,
} from "@commentzrus/protocol-sdk/browser";

function formatProfileHandle(userId) {
  const id = String(userId || "").trim();
  return id.length >= 6 ? `reviewer_${id.slice(-6)}` : "reviewer";
}

export function ProfilePageClient() {
  const { hasPrivy } = useAuthMode();
  if (!hasPrivy) {
    return <ProfilePageInner privy={null} />;
  }
  return <ProfilePagePrivy />;
}

function ProfilePagePrivy() {
  const privy = usePrivy();
  return <ProfilePageInner privy={privy} />;
}

function ProfilePageInner({ privy }) {
  const searchParams = useSearchParams();
  const initialPeer = searchParams?.get("dm") || "";
  const initialVideo = searchParams?.get("video") || "";

  const { sessionUser, loading: sessionLoading, setSessionUser } = useSession();
  const { resetAuthRole } = useAuthMode();
  const [profileLoading, setProfileLoading] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [specialties, setSpecialties] = useState("");
  const [reviewsCompleted, setReviewsCompleted] = useState(0);
  const [credibility, setCredibility] = useState(0);
  const [myVideos, setMyVideos] = useState([]);
  const [savingProfile, setSavingProfile] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [banner, setBanner] = useState({ type: "", text: "" });

  async function handleSignOut() {
    setSigningOut(true);
    try {
      clearWebDelegatedSession();
      await clearWatchdogPosts?.().catch(() => {});
      await privy?.logout?.().catch(() => {});
      clearStalePrivyStorage();
      resetAuthRole();
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" }).catch(() => {});
      setSessionUser(null);
      clearWebDelegatedSession();
      if (typeof window !== "undefined") {
        window.location.href = "/";
      }
    } finally {
      setSigningOut(false);
    }
  }

  const flash = useCallback((type, text) => {
    setBanner({ type, text });
  }, []);

  const loadProfileData = useCallback(async (user) => {
    if (!user?.id) {
      setDisplayName("");
      setBio("");
      setSpecialties("");
      setReviewsCompleted(0);
      setCredibility(0);
      setMyVideos([]);
      setProfileLoading(false);
      return;
    }
    setProfileLoading(true);
    try {
      const [pRes, vRes] = await Promise.all([
        fetch("/api/reviewer-profile", { credentials: "include" }),
        fetch("/api/videos", { credentials: "include" }),
      ]);
      if (pRes.ok) {
        const pj = await pRes.json();
        const prof = pj.profile || {};
        setDisplayName(pj.displayName || user.displayName || "");
        setBio(prof.bio || "");
        setSpecialties(prof.specialties || "");
        setReviewsCompleted(Number(prof.reviews_completed ?? prof.reviewsCompleted ?? 0));
        setCredibility(Number(prof.credibility_score ?? prof.credibilityScore ?? 0));
      }
      if (vRes.ok) {
        const vj = await vRes.json();
        setMyVideos(vj.videos || []);
      }
    } catch {
      // keep existing state on transient fetch error
    } finally {
      setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfileData(sessionUser);
  }, [sessionUser, loadProfileData]);

  const loading = sessionLoading || (Boolean(sessionUser?.id) && profileLoading);

  async function saveProfile(e) {
    e.preventDefault();
    setSavingProfile(true);
    setBanner({ type: "", text: "" });
    try {
      const res = await fetch("/api/reviewer-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ displayName, bio, specialties }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash("error", j.error || "Could not save profile.");
      } else {
        if (typeof j.displayName === "string") setDisplayName(j.displayName);
        flash("ok", "Profile updated.");
      }
    } catch (err) {
      flash("error", err?.message || "Could not save profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  return (
    <div className="site">
      <SiteHeader />

      {loading ? (
        <section className="panel">
          <p className="muted">Loading your profile…</p>
        </section>
      ) : !sessionUser ? (
        <section className="panel">
          <h1>Sign in to view your Profile &amp; Direct Messages</h1>
          <p className="muted">
            Sign in on the home studio or dashboard to manage your reviewer profile, direct messages, and private video invites.
          </p>
          <div className="cta-row" style={{ marginTop: "0.85rem" }}>
            <Link href="/" className="btn btn-primary">
              Go to Home Studio →
            </Link>
            <Link href="/dashboard" className="btn btn-secondary">
              Open Dashboard
            </Link>
          </div>
        </section>
      ) : (
        <div style={{ display: "grid", gap: "1rem" }}>
          <section className="hero section" style={{ marginBottom: 0 }}>
            <div className="item-card__head">
              <div>
                <h1 style={{ marginBottom: "0.3rem" }}>
                  Your Profile · {displayName.trim() || formatProfileHandle(sessionUser.id)}
                </h1>
                <div className="cta-row">
                  <span className="badge badge--ok">
                    {reviewsCompleted} review{reviewsCompleted === 1 ? "" : "s"} completed
                  </span>
                  <span className="badge">Credibility {credibility.toFixed(1)}</span>
                  <span className="badge">
                    {myVideos.length} video{myVideos.length === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
              <div className="cta-row">
                <Link href="/?view=mine" className="btn btn-secondary btn-sm">
                  My Links
                </Link>
                <Link href="/dashboard" className="btn btn-secondary btn-sm">
                  Dashboard
                </Link>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleSignOut}
                  disabled={signingOut}
                >
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
              </div>
            </div>
          </section>

          {banner.text ? (
            <p
              className={banner.type === "error" ? "msg error" : "msg ok"}
              role={banner.type === "error" ? "alert" : "status"}
            >
              {banner.text}
            </p>
          ) : null}

          {/* Direct Messages & Private Video Invites */}
          <DirectMessagesPanel
            initialPeerUserId={initialPeer}
            initialVideoId={initialVideo}
            myVideos={myVideos}
            flash={flash}
          />

          {/* Reviewer & Creator Profile Settings */}
          <section className="panel" style={{ marginBottom: 0 }}>
            <h2>Profile details</h2>
            <p className="muted" style={{ fontSize: "0.86rem" }}>
              Shown on your video links, comments, direct messages, and leaderboard. Comment Protocol
              usernames sync automatically for commenters unless you set a custom creator name here.
            </p>
            <form onSubmit={saveProfile}>
              <div className="field">
                <label htmlFor="profile-display-name">Display name (Creator / Public Handle)</label>
                <input
                  id="profile-display-name"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g. Muse Charm or @yourhandle"
                  maxLength={40}
                />
              </div>
              <div className="field">
                <label htmlFor="profile-specialties">Specialties (comma-separated)</label>
                <input
                  id="profile-specialties"
                  value={specialties}
                  onChange={(e) => setSpecialties(e.target.value)}
                  placeholder="e.g. YouTube hooks, TikTok pacing, SaaS product demos"
                />
              </div>
              <div className="field">
                <label htmlFor="profile-bio">Bio</label>
                <textarea
                  id="profile-bio"
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Tell creators about your editing, audience, or storytelling background…"
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={savingProfile}>
                {savingProfile ? "Saving…" : "Save profile"}
              </button>
            </form>
          </section>

          {/* My Public & Private Video Links */}
          <section className="panel" style={{ marginBottom: 0 }}>
            <div className="item-card__head">
              <h2 style={{ margin: 0 }}>Your Video Links ({myVideos.length})</h2>
              <Link href="/" className="btn btn-secondary btn-sm">
                + Upload / Link Video
              </Link>
            </div>
            {myVideos.length === 0 ? (
              <p className="muted" style={{ marginTop: "0.5rem" }}>
                You haven&apos;t posted any videos yet.
              </p>
            ) : (
              <div style={{ display: "grid", gap: "0.6rem", marginTop: "0.75rem" }}>
                {myVideos.map((v) => {
                  const vis = v.visibility || (v.is_public || v.isPublic ? "public" : "private");
                  const codeGated = vis === "private" && Boolean(v.require_access_code || v.requireAccessCode);
                  return (
                    <div key={v.id} className="item-card" style={{ marginBottom: 0 }}>
                      <div className="item-card__head">
                        <div>
                          <strong>{v.title}</strong>
                          <div className="cta-row" style={{ marginTop: "0.3rem" }}>
                            <span className={vis === "public" ? "badge badge--ok" : "badge badge--warn"}>
                              {vis === "public"
                                ? "Public on site"
                                : codeGated
                                  ? "Private · One-time code"
                                  : "Private direct link"}
                            </span>
                          </div>
                        </div>
                        <Link
                          href={`/videos/${encodeURIComponent(v.id)}`}
                          className="btn btn-secondary btn-sm"
                        >
                          {vis === "private" ? "Manage access codes →" : "Open video →"}
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
