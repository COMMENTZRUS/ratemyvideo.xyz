"use client";

import Link from "next/link";
import { videoThreadTarget } from "@/lib/commentProtocol/target";
import styles from "@/app/v2/v2.module.css";

export function StudioMyLinksView({
  myVideos,
  copiedKey,
  copyText,
  confirmDeleteVideoId,
  setConfirmDeleteVideoId,
  deletingVideoId,
  handleDeleteVideo,
  handleSignOut,
  onNewVideo,
  onUploadFirst,
}) {
  return (
    <section>
      <div className={styles.sectionBar}>
        <div>
          <h1 className={styles.sectionTitle} style={{ fontSize: "1.65rem" }}>
            My Video Links
          </h1>
          <p className={styles.sectionHint}>Share links, copy embeds, or open advanced studio analytics.</p>
        </div>
        <div className={styles.pillRow}>
          <Link href="/dashboard" className={`${styles.btnSecondary} ${styles.btnSm}`}>
            Dashboard
          </Link>
          <Link href="/profile" className={`${styles.btnSecondary} ${styles.btnSm}`}>
            Profile &amp; DMs
          </Link>
          <button
            type="button"
            className={`${styles.btnSecondary} ${styles.btnSm}`}
            onClick={handleSignOut}
          >
            Sign out
          </button>
          <button
            type="button"
            className={`${styles.btnPrimary} ${styles.btnSm}`}
            onClick={onNewVideo}
          >
            + New video
          </button>
        </div>
      </div>

      <div className={styles.listCard}>
        {myVideos.length === 0 ? (
          <div style={{ textAlign: "center", padding: "1.5rem 0" }}>
            <p style={{ margin: "0 0 0.85rem", color: "#456377" }}>You haven&apos;t uploaded any videos yet.</p>
            <button type="button" className={styles.btnPrimary} onClick={onUploadFirst}>
              Upload your first video
            </button>
          </div>
        ) : (
          myVideos.map((v) => {
            const isPublic =
              Boolean(v.is_public || v.isPublic) && (v.visibility || "public") === "public";
            const isCodeGated = !isPublic && Boolean(v.require_access_code || v.requireAccessCode);
            const shareUrl = videoThreadTarget(v.id).id;
            return (
              <div key={v.id} className={styles.linkRow}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <strong style={{ color: "#0e2536" }}>{v.title}</strong>
                    <span
                      className={`${styles.statusPill} ${isPublic ? styles.statusPublic : styles.statusDraft}`}
                    >
                      {isPublic
                        ? "🌐 Public"
                        : isCodeGated
                          ? "🔑 Private · One-time code"
                          : "🔒 Private link"}
                    </span>
                  </div>
                  {v.description ? (
                    <p style={{ margin: "0.25rem 0 0", fontSize: "0.84rem", color: "#526f82" }}>{v.description}</p>
                  ) : null}
                </div>
                <div className={styles.pillRow}>
                  <button
                    type="button"
                    className={`${styles.btnPrimary} ${styles.btnSm}`}
                    onClick={() => copyText(`mine-${v.id}`, shareUrl, "Share link")}
                  >
                    {copiedKey === `mine-${v.id}` ? "Copied ✓" : "Copy link"}
                  </button>
                  <Link
                    href={`/videos/${encodeURIComponent(v.id)}`}
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                  >
                    {isPublic ? "Open ↗" : "Manage access ↗"}
                  </Link>
                  <Link
                    href={`/profile?video=${encodeURIComponent(v.id)}`}
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                  >
                    ✉ Invite via DM
                  </Link>
                  {confirmDeleteVideoId === v.id ? (
                    <>
                      <button
                        type="button"
                        className={`${styles.btnDanger} ${styles.btnSm}`}
                        disabled={deletingVideoId === v.id}
                        onClick={() => handleDeleteVideo(v)}
                      >
                        {deletingVideoId === v.id ? "Deleting…" : "Confirm delete"}
                      </button>
                      <button
                        type="button"
                        className={`${styles.btnSecondary} ${styles.btnSm}`}
                        disabled={deletingVideoId === v.id}
                        onClick={() => setConfirmDeleteVideoId("")}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`${styles.btnDanger} ${styles.btnSm}`}
                      onClick={() => setConfirmDeleteVideoId(v.id)}
                    >
                      Delete video
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
