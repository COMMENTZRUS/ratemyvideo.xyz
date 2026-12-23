"use client";

import Link from "next/link";
import { buildEmbedScriptSnippet } from "@/lib/commentProtocol/embed";
import { pickPanoramaPlaybackId } from "@/lib/panoramaMarket";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import styles from "@/app/v2/v2.module.css";

export function StudioStepShare({
  published,
  copiedKey,
  copyText,
  generatingCode,
  mintAdditionalCode,
  startOver,
  hasPrivy,
  bountyRefreshKey,
  onBountyFunded,
  flash,
}) {
  if (!published) return null;

  return (
    <div>
      <div className={styles.shareHero}>
        <span className={styles.shareBadge}>
          {published.visibility === "private"
            ? published.requireAccessCode
              ? "🔑 Private link · One-time code gated"
              : "🔒 Private direct link ready"
            : "✓ Live on website & ready to share"}
        </span>
        <h2 className={styles.shareTitle}>{published.video.title}</h2>
        <p style={{ margin: 0, fontSize: "0.88rem", color: "#4c6a7d" }}>
          {published.grossCents >= 100
            ? `$${(published.grossCents / 100).toFixed(2)} ${published.railLabel} · ${published.ruleLabel}`
            : published.visibility === "private"
              ? "Hidden from the site — share directly with your private audience"
              : "Open for feedback with embedded Comment Protocol comments"}
        </p>
      </div>

      <div className={styles.shareLinkBox}>
        <span className={styles.shareUrlText}>{published.videoShareUrl}</span>
        <button
          type="button"
          className={`${styles.btnPrimary} ${styles.btnSm}`}
          onClick={() => copyText("pub-link", published.videoShareUrl, "Share link")}
        >
          {copiedKey === "pub-link" ? "Copied ✓" : "Copy link"}
        </button>
      </div>

      {published.visibility === "private" && published.requireAccessCode ? (
        <div className={styles.fundBox} style={{ marginBottom: "1rem" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "0.5rem",
              flexWrap: "wrap",
              marginBottom: "0.55rem",
            }}
          >
            <strong style={{ fontSize: "0.86rem", color: "#123b54" }}>
              🔑 One-time access codes (single-use)
            </strong>
            <div className={styles.pillRow}>
              <button
                type="button"
                className={`${styles.btnSecondary} ${styles.btnSm}`}
                disabled={generatingCode}
                onClick={mintAdditionalCode}
              >
                {generatingCode ? "Generating…" : "+ Another code"}
              </button>
              <Link
                href={`/profile?video=${encodeURIComponent(published.video.id)}`}
                className={`${styles.btnPrimary} ${styles.btnSm}`}
              >
                ✉ Invite via DM
              </Link>
            </div>
          </div>
          {(published.accessCodes || []).map((c) => {
            const directUnlock = `${published.videoShareUrl}?code=${encodeURIComponent(c.code)}`;
            return (
              <div
                key={c.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                  flexWrap: "wrap",
                  padding: "0.45rem 0.65rem",
                  borderRadius: "0.65rem",
                  background: "rgba(255,255,255,0.88)",
                  marginBottom: "0.4rem",
                }}
              >
                <code style={{ fontWeight: 800, color: "#0b5b91", fontSize: "0.9rem" }}>{c.code}</code>
                <div className={styles.pillRow}>
                  <button
                    type="button"
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                    onClick={() => copyText(`pub-code-${c.id}`, c.code, "Access code")}
                  >
                    {copiedKey === `pub-code-${c.id}` ? "Copied ✓" : "Copy code"}
                  </button>
                  <button
                    type="button"
                    className={`${styles.btnPrimary} ${styles.btnSm}`}
                    onClick={() => copyText(`pub-unlock-${c.id}`, directUnlock, "Private invite link")}
                  >
                    {copiedKey === `pub-unlock-${c.id}` ? "Copied ✓" : "Copy unlock link"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : published.visibility === "private" ? (
        <div className={styles.pillRow} style={{ justifyContent: "center", marginBottom: "0.85rem" }}>
          <Link
            href={`/profile?video=${encodeURIComponent(published.video.id)}`}
            className={`${styles.btnPrimary} ${styles.btnSm}`}
          >
            ✉ Invite reviewers via Direct Message
          </Link>
        </div>
      ) : null}

      <div className={styles.pillRow} style={{ justifyContent: "center", marginBottom: "1rem" }}>
        <Link
          href={`/videos/${encodeURIComponent(published.video.id)}`}
          className={`${styles.btnSecondary} ${styles.btnSm}`}
        >
          Open video page ↗
        </Link>
        <button
          type="button"
          className={`${styles.btnSecondary} ${styles.btnSm}`}
          onClick={() =>
            copyText(
              "pub-embed",
              buildEmbedScriptSnippet({
                mode: "protocol",
                targetUrl: published.videoShareUrl,
                appId: "ratemyvideo",
              }),
              "Embed snippet",
            )
          }
        >
          {copiedKey === "pub-embed" ? "Embed copied ✓" : "Copy embed code"}
        </button>
        <button type="button" className={`${styles.btnSecondary} ${styles.btnSm}`} onClick={startOver}>
          + Post another video
        </button>
      </div>

      {published.grossCents >= 100 && published.funded ? (
        <div
          className={styles.fundBox}
          style={{
            background: "rgba(231, 251, 242, 0.92)",
            borderColor: "rgba(16, 185, 129, 0.35)",
            color: "#0b5d40",
            fontWeight: 700,
            fontSize: "0.86rem",
          }}
        >
          ✓ Prize pool funded on-chain (${(published.grossCents / 100).toFixed(2)}{" "}
          {published.railLabel}) — locked in escrow and ready for commenters!
        </div>
      ) : published.grossCents >= 100 && hasPrivy ? (
        <div className={styles.fundBox}>
          <p style={{ margin: "0 0 0.6rem", fontSize: "0.84rem", fontWeight: 700, color: "#153a52" }}>
            Fund your USDC bounty on-chain
          </p>
          <SolanaFundButton
            requestId={published.requestId}
            refreshKey={bountyRefreshKey}
            onFunded={onBountyFunded}
            flash={flash}
          />
        </div>
      ) : null}

      <div style={{ marginTop: "1rem" }}>
        <PanoramaCreatorVideo
          compact
          panoramaVideoId={pickPanoramaPlaybackId(published.video)}
          rmvVideoId={published.video.id}
          fallbackBlobUrl={published.video.blob_url || ""}
          title={published.video.title}
        />
        <div style={{ marginTop: "0.85rem" }}>
          <CommentProtocolEmbed
            targetUrl={published.videoShareUrl}
            shareUrl={published.videoShareUrl}
            compact
            minHeight={360}
            title={`Comments on ${published.video.title}`}
          />
        </div>
      </div>
    </div>
  );
}
