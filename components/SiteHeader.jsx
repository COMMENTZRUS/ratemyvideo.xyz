"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import styles from "./SiteHeader.module.css";

const COMMENTER_LOGIN_URL = `${(
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_SITE_URL || "https://www.commentprotocol.com"
).replace(/\/$/, "")}/thread/ratemyvideo.xyz`;

/**
 * Unified top navigation bar shared across every page on ratemyvideo.xyz.
 * Account actions (My Links, Profile & DMs, Sign out) live inside the user Dashboard (/dashboard).
 */
export function SiteHeader({
  activeView = "",
  onSelectView = null,
  discoverCount = 0,
  sessionUser: externalSessionUser = undefined,
  onSignIn = null,
  syncingAuth = false,
  rightSlot = null,
}) {
  const pathname = usePathname();
  const [fetchedUser, setFetchedUser] = useState(null);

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

  const isHome = pathname === "/";
  const isPostActive = isHome && (activeView === "post" || !activeView);
  const isWatchActive =
    (isHome && activeView === "watch") || pathname === "/discover" || pathname?.startsWith("/discover/");
  const isHowActive = pathname === "/how-it-works" || pathname === "/about";
  const isDashboardActive =
    pathname === "/dashboard" ||
    pathname?.startsWith("/dashboard/") ||
    pathname === "/profile" ||
    pathname?.startsWith("/profile/") ||
    (isHome && activeView === "mine");

  return (
    <header className={styles.topbar}>
      {onSelectView ? (
        <Link href="/" className={styles.brandGroup} onClick={() => onSelectView("post")} aria-label="ratemyvideo">
          <span className={styles.brandWordmark}>
            <span>ratemy</span>
            <span>video</span>
          </span>
        </Link>
      ) : (
        <Link href="/" className={styles.brandGroup} aria-label="ratemyvideo">
          <span className={styles.brandWordmark}>
            <span>ratemy</span>
            <span>video</span>
          </span>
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
              href="/dashboard"
              className={
                isDashboardActive
                  ? `${styles.btnSecondary} ${styles.btnSecondaryActive}`
                  : styles.btnPrimary
              }
            >
              Dashboard
            </Link>
            {rightSlot}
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
