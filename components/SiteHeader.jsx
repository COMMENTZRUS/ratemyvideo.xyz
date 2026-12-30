"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/components/SessionContext";
import { useAuthMode } from "@/components/AuthModeContext";
import styles from "./SiteHeader.module.css";

/**
 * Unified top navigation bar shared across every page on ratemyvideo.xyz.
 * Account actions (My Links, Profile & DMs, Sign out) live inside the user Dashboard (/dashboard).
 * Commenter Login opens Comment Protocol's Privy modal directly in-app (no redirect to commentprotocol.com);
 * Creator Login opens RateMyVideo's Privy modal directly in-app.
 */
export function SiteHeader({
  activeView = "",
  onSelectView = null,
  discoverCount = 0,
  sessionUser: externalSessionUser = undefined,
  onSignIn = null,
  onCommenterSignIn = null,
  syncingAuth = false,
  rightSlot = null,
}) {
  const pathname = usePathname();
  const { sessionUser: contextSessionUser } = useSession();
  const {
    authRole,
    syncingGlobalAuth,
    authError,
    clearAuthError,
    openCreatorLogin,
    openCommenterLogin,
  } = useAuthMode();

  const user = externalSessionUser === undefined ? contextSessionUser : externalSessionUser;
  const isBusy = Boolean(syncingAuth || syncingGlobalAuth);
  const handleCreatorClick = onSignIn || openCreatorLogin;
  const handleCommenterClick = onCommenterSignIn || openCommenterLogin;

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
    <>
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
              <button
                type="button"
                className={`${styles.btnSecondary} ${styles.btnLogin}`}
                onClick={handleCommenterClick}
                disabled={isBusy}
                title="Sign in with Comment Protocol Privy to comment, upvote, and earn USDC tips"
              >
                {isBusy && authRole === "commenter" ? "Connecting…" : "Commenter Login"}
              </button>
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnLogin}`}
                onClick={handleCreatorClick}
                disabled={isBusy}
                title="Sign in with RateMyVideo to post videos, fund USDC bounties, and message reviewers"
              >
                {isBusy && authRole !== "commenter" ? "Connecting…" : "Creator Login"}
              </button>
            </>
          )}
        </div>
      </header>
      {authError ? (
        <div
          role="alert"
          style={{
            maxWidth: 1120,
            margin: "0.5rem auto 0",
            padding: "0.6rem 0.9rem",
            borderRadius: 12,
            background: "rgba(254, 242, 242, 0.96)",
            border: "1px solid rgba(239, 68, 68, 0.35)",
            color: "#991b1b",
            fontSize: "0.84rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <span>{authError}</span>
          <button
            type="button"
            onClick={clearAuthError}
            aria-label="Dismiss sign-in error"
            style={{
              background: "transparent",
              border: 0,
              color: "#991b1b",
              fontWeight: 700,
              cursor: "pointer",
              fontSize: "1rem",
              lineHeight: 1,
            }}
          >
            ×
          </button>
        </div>
      ) : null}
    </>
  );
}
