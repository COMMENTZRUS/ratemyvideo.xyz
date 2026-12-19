"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { getRmvAppId } from "@/lib/commentProtocol/constants";
import {
  buildDomainEmbedSrc,
  buildEmbedScriptSnippet,
  buildOpenThreadHref,
  buildProtocolEmbedSrc,
  isTrustedEmbedMessageOrigin,
  resolveCommentProtocolEmbedOrigin,
} from "@/lib/commentProtocol/embed";

/**
 * Drop-in Comment Protocol embedded comments widget (matching https://www.commentprotocol.com/developers).
 *
 * - Automatically embeds per-video Comment Protocol comments with origin-verified
 *   `commentprotocol:resize` postMessage auto-sizing.
 * - Supports both `protocol` mode (exact per-video URL signed comments + Solana proof badges)
 *   and `domain` mode (domain thread + live USDC prize pool + inline composer).
 * - Exposes one-click "Copy share link" and "Embed code" (`embed.js` 1-line script) controls.
 */
export function CommentProtocolEmbed({
  targetUrl,
  shareUrl = "",
  defaultMode = "protocol",
  domain = "ratemyvideo.xyz",
  appId = "",
  theme = "light",
  minHeight = 420,
  title = "Comment Protocol discussion",
  compact = false,
  showShareLink = true,
}) {
  const reactId = useId();
  const embedId = useMemo(
    () => `cp_rmv_${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}`,
    [reactId],
  );
  const resolvedAppId = appId || getRmvAppId();
  const embedOrigin = useMemo(() => resolveCommentProtocolEmbedOrigin(), []);
  const clampedInitialHeight = Math.min(3000, Math.max(260, Number(minHeight) || 420));

  const [mode, setMode] = useState(defaultMode === "domain" ? "domain" : "protocol");
  const [iframeHeight, setIframeHeight] = useState(clampedInitialHeight);
  const [showCode, setShowCode] = useState(false);
  const [copiedKey, setCopiedKey] = useState("");

  useEffect(() => {
    setIframeHeight(clampedInitialHeight);
  }, [mode, targetUrl, clampedInitialHeight]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    function onMessage(event) {
      if (!isTrustedEmbedMessageOrigin(event.origin, embedOrigin)) return;
      const data = event.data;
      if (!data || data.type !== "commentprotocol:resize") return;
      if (data.embedId && data.embedId !== embedId) return;
      const nextH = Number.parseInt(String(data.height ?? ""), 10);
      if (Number.isFinite(nextH) && nextH >= 260 && nextH <= 4000) {
        setIframeHeight(nextH);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [embedId, embedOrigin]);

  const copyText = useCallback(async (key, text) => {
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((curr) => (curr === key ? "" : curr));
      }, 1800);
    } catch {
      // Clipboard API unavailable
    }
  }, []);

  const iframeSrc = useMemo(() => {
    if (!targetUrl) return "";
    try {
      if (mode === "domain") {
        return buildDomainEmbedSrc({
          domain,
          targetUrl,
          theme,
          embedId,
          origin: embedOrigin,
        });
      }
      return buildProtocolEmbedSrc({
        targetUrl,
        appId: resolvedAppId,
        theme,
        embedId,
        origin: embedOrigin,
      });
    } catch {
      return "";
    }
  }, [mode, domain, targetUrl, resolvedAppId, theme, embedId, embedOrigin]);

  const scriptSnippet = useMemo(() => {
    if (!targetUrl) return "";
    try {
      return buildEmbedScriptSnippet({
        mode,
        targetUrl,
        domain,
        appId: resolvedAppId,
        theme,
        height: clampedInitialHeight,
        origin: embedOrigin,
      });
    } catch {
      return "";
    }
  }, [mode, targetUrl, domain, resolvedAppId, theme, clampedInitialHeight, embedOrigin]);

  const openThreadHref = useMemo(
    () => (targetUrl ? buildOpenThreadHref(targetUrl, embedOrigin) : ""),
    [targetUrl, embedOrigin],
  );

  if (!iframeSrc) return null;

  const effectiveShareUrl = shareUrl || targetUrl;

  return (
    <div
      style={{
        marginTop: compact ? "0.65rem" : "1rem",
        border: "1px solid rgba(102, 148, 174, 0.3)",
        borderRadius: 12,
        overflow: "hidden",
        background: "rgba(255, 255, 255, 0.72)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: compact ? "0.45rem 0.65rem" : "0.55rem 0.8rem",
          borderBottom: "1px solid rgba(102, 148, 174, 0.22)",
          background: "rgba(236, 245, 250, 0.85)",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <strong style={{ fontSize: "0.84rem" }}>Comment Protocol</strong>
          <button
            type="button"
            className={mode === "protocol" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
            onClick={() => setMode("protocol")}
          >
            Video thread
          </button>
          <button
            type="button"
            className={mode === "domain" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
            onClick={() => setMode("domain")}
          >
            Domain pool &amp; Tipping
          </button>
          <span className="muted" style={{ fontSize: "0.75rem" }}>
            Commenters sign in &amp; tip with Comment Protocol below
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          {showShareLink && effectiveShareUrl ? (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => copyText("share", effectiveShareUrl)}
            >
              {copiedKey === "share" ? "Link copied ✓" : "Copy share link"}
            </button>
          ) : null}
          {scriptSnippet ? (
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setShowCode((v) => !v)}
            >
              {showCode ? "Hide embed code" : "Embed code"}
            </button>
          ) : null}
          {openThreadHref ? (
            <a
              href={openThreadHref}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-secondary"
            >
              Open thread ↗
            </a>
          ) : null}
        </div>
      </div>

      {showCode && scriptSnippet ? (
        <div
          style={{
            padding: "0.65rem 0.8rem",
            borderBottom: "1px solid rgba(102, 148, 174, 0.22)",
            background: "#131c24",
            color: "#d8f3dc",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8,
              marginBottom: 6,
              fontSize: "0.78rem",
              color: "#bfd8e6",
            }}
          >
            <span>Drop-in Comment Protocol script (commentprotocol.com/developers)</span>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => copyText("embed", scriptSnippet)}
            >
              {copiedKey === "embed" ? "Copied ✓" : "Copy snippet"}
            </button>
          </div>
          <pre
            style={{
              margin: 0,
              overflowX: "auto",
              fontSize: "0.76rem",
              lineHeight: 1.45,
              whiteSpace: "pre-wrap",
              wordBreak: "break-all",
            }}
          >
            <code>{scriptSnippet}</code>
          </pre>
        </div>
      ) : null}

      <iframe
        key={iframeSrc}
        src={iframeSrc}
        title={title}
        loading="lazy"
        allow="clipboard-write; publickey-credentials-get"
        style={{
          width: "100%",
          minHeight: `${clampedInitialHeight}px`,
          height: `${iframeHeight}px`,
          border: 0,
          display: "block",
          background: "transparent",
        }}
      />
    </div>
  );
}
