"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./SiteHeader.module.css";

const COMMENTER_LOGIN_URL = `${(
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_SITE_URL || "https://www.commentprotocol.com"
).replace(/\/$/, "")}/thread/ratemyvideo.xyz`;

/**
 * Unified top navigation bar shared across every page on ratemyvideo.xyz
 * (/, /how-it-works, /profile, /dashboard, /discover, /videos/[id], /review-requests/[id], /privacy, /terms).
 */
export function SiteHeader({
  activeView = "",
  onSelectView = null,
  discoverCount = 0,
  myCount = 0,
  sessionUser: externalSessionUser = undefined,
  onSignIn = null,
  onSignOut = null,
  syncingAuth = false,
  rightSlot = null,
}) {
  const pathname = usePathname();
  const [fetchedUser, setFetchedUser] = useState(null);
  const [signingOut, setSigningOut] = useState(false);

  const managesOwnSession = externalSessionUser === undefined;

  useEffect(() => {
    if (!managesOwnSession) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/session", { credentials: "include" });
        if (!res.ok) return;
        const j = await res.json();
        if (!cancelled) setFetchedUser(j.user || null);
      } catch {
        // ignore transient network errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [managesOwnSession, pathname]);

  const user = managesOwnSession ? fetchedUser : externalSessionUser;

  async function handleDefaultSignOut() {
    if (onSignOut) {
      await onSignOut();
      return;
    }
    setSigningOut(true);
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      setFetchedUser(null);
      if (typeof window !== "undefined") {
        window.location.href = "/";
      }
    } finally {
      setSigningOut(false);
    }
  }

  const isHome = pathname === "/";
  const isPostActive = isHome && (activeView === "post" || !activeView);
  const isWatchActive =
    (isHome && activeView === "watch") || pathname === "/discover" || pathname?.startsWith("/discover/");
  const isMineActive = isHome && activeView === "mine";
  const isHowActive = pathname === "/how-it-works" || pathname === "/about";
  const isProfileActive = pathname === "/profile" || pathname?.startsWith("/profile/");

  return (
    <header className={styles.topbar}>
      {onSelectView ? (
        <Link href="/" className={styles.brandGroup} onClick={() => onSelectView("post")}>
          <span className={styles.brandDot} aria-hidden="true" />
          <span>ratemyvideo.xyz</span>
        </Link>
      ) : (
        <Link href="/" className={styles.brandGroup}>
          <span className={styles.brandDot} aria-hidden="true" />
          <span>ratemyvideo.xyz</span>
        </Link>
      )}

      <nav className={styles.segmented} aria-label="Primary navigation">
        {onSelectView ? (
          <button
            type="button"
            className={`${styles.segBtn} ${isPostActive ? styles.segBtnActive : ""}`}
            onClick={() => onSelectView("post")}
          >
            + Post Video
          </button>
        ) : (
          <Link href="/" className={`${styles.segBtn} ${isPostActive ? styles.segBtnActive : ""}`}>
            + Post Video
          </Link>
        )}

        {onSelectView ? (
          <button
            type="button"
            className={`${styles.segBtn} ${isWatchActive ? styles.segBtnActive : ""}`}
            onClick={() => onSelectView("watch")}
          >
            Watch &amp; Comment
            {discoverCount > 0 ? <span className={styles.segCount}>{discoverCount}</span> : null}
          </button>
        ) : (
          <Link
            href="/?view=watch"
            className={`${styles.segBtn} ${isWatchActive ? styles.segBtnActive : ""}`}
          >
            Watch &amp; Comment
          </Link>
        )}

        {user ? (
          onSelectView ? (
            <button
              type="button"
              className={`${styles.segBtn} ${isMineActive ? styles.segBtnActive : ""}`}
              onClick={() => onSelectView("mine")}
            >
              My Links
              {myCount > 0 ? <span className={styles.segCount}>{myCount}</span> : null}
            </button>
          ) : (
            <Link
              href="/?view=mine"
              className={`${styles.segBtn} ${isMineActive ? styles.segBtnActive : ""}`}
            >
              My Links
            </Link>
          )
        ) : null}
      </nav>

      <div className={styles.authArea}>
        <Link
          href="/how-it-works"
          className={`${styles.btnSecondary} ${isHowActive ? styles.btnSecondaryActive : ""}`}
        >
          How it Works
        </Link>

        {user ? (
          <>
            <Link
              href="/profile"
              className={`${styles.btnSecondary} ${isProfileActive ? styles.btnSecondaryActive : ""}`}
            >
              Profile &amp; DMs
            </Link>
            {rightSlot || (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={handleDefaultSignOut}
                disabled={signingOut}
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            )}
          </>
        ) : rightSlot ? (
          rightSlot
        ) : (
          <>
            <a
              href={COMMENTER_LOGIN_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.btnSecondary}
              title="Sign in with Comment Protocol to comment, upvote, and earn USDC tips"
            >
              Commenter Login
            </a>
            {onSignIn ? (
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={onSignIn}
                disabled={syncingAuth}
                title="Sign in with RateMyVideo to post videos, fund USDC bounties, and message reviewers"
              >
                {syncingAuth ? "Connecting…" : "Creator Login"}
              </button>
            ) : (
              <Link
                href="/?signin=1"
                className={styles.btnPrimary}
                title="Sign in with RateMyVideo to post videos, fund USDC bounties, and message reviewers"
              >
                Creator Login
              </Link>
            )}
          </>
        )}
      </div>
    </header>
  );
}
