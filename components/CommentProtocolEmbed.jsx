"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { computeTargetHashAsync } from "@commentzrus/protocol-sdk/browser";
import { verifyProtocolTreeLocally } from "@/lib/commentProtocol/adapter";
import {
  getRmvAppId,
  loadCustomIndexerOrigin,
  safeArweaveUrl,
} from "@/lib/commentProtocol/constants";
import { ForceIncludeWatchdogBar } from "@/components/ForceIncludeWatchdogBar";
import {
  buildDomainEmbedSrc,
  buildEmbedScriptSnippet,
  buildOpenThreadHref,
  buildProtocolEmbedSrc,
  isTrustedEmbedMessageOrigin,
  resolveCommentProtocolEmbedOrigin,
} from "@/lib/commentProtocol/embed";

function formatShortDate(iso) {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

function ProtocolCommentCard({ node, depth = 0 }) {
  const author =
    node.authorUsername ||
    (typeof node.authorWallet === "string" && node.authorWallet
      ? `${node.authorWallet.slice(0, 6)}…${node.authorWallet.slice(-4)}`
      : "commenter");
  const commitTx = typeof node.commitTxSignature === "string" ? node.commitTxSignature.trim() : "";
  const arweaveUrl = safeArweaveUrl(node.arweaveTxId, node.arweaveUrl);
  const cleanForceTx = typeof node.forceIncludeTxSig === "string" ? node.forceIncludeTxSig.trim() : "";
  const isForceIncluded = node.source === "solana_force_include" || Boolean(cleanForceTx);
  const localVer = node.localVerification || null;
  const isTampered = localVer?.status === "tampered";

  return (
    <div
      style={{
        marginLeft: Math.min(depth, 4) * 16,
        marginBottom: 10,
        padding: "0.75rem 0.9rem",
        borderRadius: 14,
        border:
          isTampered
            ? "1px solid rgba(220, 38, 38, 0.45)"
            : "1px solid rgba(108, 152, 178, 0.22)",
        background: "rgba(255, 255, 255, 0.95)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
          fontSize: "0.78rem",
          color: "#466478",
          marginBottom: 4,
        }}
      >
        <strong style={{ color: "#0e2536" }}>{author}</strong>
        {node.createdAt ? <span>· {formatShortDate(node.createdAt)}</span> : null}
        {typeof node.score === "number" ? <span>· ▲ {node.score}</span> : null}
        {localVer?.status === "verified" ? (
          <span
            className="badge badge--ok"
            title={localVer.summary}
            style={{ fontSize: "0.72rem" }}
          >
            ✓ Verified locally
          </span>
        ) : isTampered ? (
          <span
            className="badge badge--warn"
            title={localVer.summary}
            style={{ fontSize: "0.72rem", color: "#991b1b" }}
          >
            ⚠ Unverified
          </span>
        ) : localVer?.status === "legacy" ? (
          <span
            className="badge"
            title={localVer.summary || "Unsigned legacy indexer record"}
            style={{ fontSize: "0.72rem", opacity: 0.85 }}
          >
            Unsigned legacy
          </span>
        ) : null}
        {!isTampered && commitTx ? (
          <a
            href={`https://solscan.io/tx/${encodeURIComponent(commitTx)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            style={{ textDecoration: "none", fontSize: "0.72rem" }}
          >
            ✓ Solana proof ↗
          </a>
        ) : !isTampered && node.verifiedOnChain ? (
          <span className="badge badge--ok" style={{ fontSize: "0.72rem" }}>
            ✓ Verified on-chain
          </span>
        ) : null}
        {!isTampered && arweaveUrl ? (
          <a
            href={arweaveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title="Permanent Arweave DA artifact"
            style={{ textDecoration: "none", fontSize: "0.72rem" }}
          >
            ✓ Arweave ↗
          </a>
        ) : null}
        {isForceIncluded ? (
          cleanForceTx ? (
            <a
              href={`https://solscan.io/tx/${encodeURIComponent(cleanForceTx)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="badge badge--warn"
              title="Force-included directly via Solana L1 SPL Memo"
              style={{ textDecoration: "none", fontSize: "0.72rem" }}
            >
              ⚡ L1 Force-Included ↗
            </a>
          ) : (
            <span className="badge badge--warn" style={{ fontSize: "0.72rem" }}>
              ⚡ L1 Force-Included
            </span>
          )
        ) : null}
      </div>
      <div
        style={{
          fontSize: "0.9rem",
          lineHeight: 1.5,
          color: "#142836",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {node.body}
      </div>
      {Array.isArray(node.replies) && node.replies.length > 0 ? (
        <div style={{ marginTop: 8 }}>
          {node.replies.map((reply) => (
            <ProtocolCommentCard key={reply.id} node={reply} depth={depth + 1} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * RateMyVideo cloud-themed Comment Protocol widget & embed code builder.
 *
 * - Renders per-video Comment Protocol comments natively in RateMyVideo's cloud-glass UI
 *   via `/api/comment-protocol/api/v1/thread/...` so it never clashes with a black iframe box
 *   or exposes raw upstream "Thread 500" errors if commentprotocol.com is temporarily offline.
 * - Exposes one-click "Copy share link", 1-line `<script src=".../embed.js">` snippet,
 *   and "Open thread ↗" controls.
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
  const [sort, setSort] = useState("reputation");
  const [comments, setComments] = useState([]);
  const [threadState, setThreadState] = useState("loading"); // loading | ready | unavailable
  const [reloadNonce, setReloadNonce] = useState(0);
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

  useEffect(() => {
    if (!targetUrl) return undefined;
    let cancelled = false;
    setThreadState("loading");

    (async () => {
      try {
        const hash = await computeTargetHashAsync("url", targetUrl);
        const qs = new URLSearchParams({
          appId: resolvedAppId,
          sort,
          filter: "all",
        });
        const customOrigin = loadCustomIndexerOrigin();
        const apiBase = customOrigin || "/api/comment-protocol";
        const res = await fetch(
          `${apiBase}/api/v1/thread/${encodeURIComponent(hash)}?${qs.toString()}`,
          { signal: AbortSignal.timeout(8_000) },
        );
        if (!res.ok) {
          if (!cancelled) {
            setComments([]);
            setThreadState("unavailable");
          }
          return;
        }
        const data = await res.json().catch(() => ({}));
        const rawList = Array.isArray(data.comments) ? data.comments : [];
        const verifiedList = await verifyProtocolTreeLocally(rawList, {
          expectedTargetHash: hash,
          appId: resolvedAppId,
        });
        if (!cancelled) {
          setComments(verifiedList);
          setThreadState("ready");
        }
      } catch {
        if (!cancelled) {
          setComments([]);
          setThreadState("unavailable");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetUrl, resolvedAppId, sort, reloadNonce]);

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
        marginTop: compact ? "0.5rem" : "0.75rem",
        border: "1px solid rgba(14, 165, 233, 0.22)",
        borderRadius: 18,
        overflow: "hidden",
        background: "rgba(255, 255, 255, 0.88)",
        boxShadow: "0 10px 26px rgba(12, 66, 118, 0.08)",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: compact ? "0.55rem 0.75rem" : "0.7rem 0.95rem",
          borderBottom: "1px solid rgba(14, 165, 233, 0.14)",
          background:
            "linear-gradient(135deg, rgba(239, 249, 255, 0.95) 0%, rgba(236, 253, 245, 0.8) 100%)",
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
          <strong style={{ fontSize: "0.86rem", color: "#0e2536" }}>Comment Protocol</strong>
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
            Domain pool
          </button>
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
            padding: "0.75rem 0.95rem",
            borderBottom: "1px solid rgba(14, 165, 233, 0.14)",
            background: "#0f2230",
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

      {mode === "domain" && threadState === "ready" ? (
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
      ) : (
        <div style={{ padding: "0.95rem 1.05rem" }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginBottom: "0.75rem",
              fontSize: "0.78rem",
              color: "#466478",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>Sort:</span>
              {["reputation", "newest", "verified_human_first"].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSort(opt)}
                  className={sort === opt ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                  style={{ fontSize: "0.74rem", padding: "0.2rem 0.58rem" }}
                >
                  {opt.replace(/_/g, " ")}
                </button>
              ))}
            </div>
            <span style={{ fontSize: "0.75rem", color: "#527084" }}>
              Synced with Comment Protocol v1
            </span>
          </div>

          <ForceIncludeWatchdogBar
            targetUrl={targetUrl}
            loadedComments={comments}
            threadLoaded={threadState === "ready"}
            threadUnavailable={threadState === "unavailable"}
            filterIsAll
            onIngested={() => setReloadNonce((n) => n + 1)}
          />

          {threadState === "loading" ? (
            <p className="muted" style={{ margin: "0.5rem 0", fontSize: "0.86rem" }}>
              Checking Comment Protocol thread…
            </p>
          ) : threadState === "unavailable" ? (
            <div
              style={{
                padding: "1rem 1.1rem",
                borderRadius: 14,
                border: "1px dashed rgba(14, 165, 233, 0.32)",
                background: "rgba(240, 249, 255, 0.78)",
              }}
            >
              <p style={{ margin: "0 0 0.35rem", fontWeight: 700, fontSize: "0.9rem", color: "#0e2536" }}>
                External Comment Protocol sync is temporarily offline
              </p>
              <p className="muted" style={{ margin: "0 0 0.7rem", fontSize: "0.83rem" }}>
                You can still post comments, upvote, tip, and settle the USDC prize pool right here
                in the <strong>Prize Pool</strong> tab. Your share link and embed code remain ready
                to copy above.
              </p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => setReloadNonce((n) => n + 1)}
                >
                  Retry sync
                </button>
                {openThreadHref ? (
                  <a
                    href={openThreadHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-sm btn-secondary"
                  >
                    Open on commentprotocol.com ↗
                  </a>
                ) : null}
              </div>
            </div>
          ) : comments.length === 0 ? (
            <div
              style={{
                padding: "1.15rem",
                textAlign: "center",
                borderRadius: 14,
                border: "1px dashed rgba(14, 165, 233, 0.28)",
                background: "rgba(244, 250, 255, 0.72)",
              }}
            >
              <p className="muted" style={{ margin: "0 0 0.6rem", fontSize: "0.86rem" }}>
                No external Comment Protocol comments synced for this link yet.
              </p>
              {openThreadHref ? (
                <a
                  href={openThreadHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm btn-primary"
                >
                  Post on Comment Protocol ↗
                </a>
              ) : null}
            </div>
          ) : (
            <div>
              {comments.map((node) => (
                <ProtocolCommentCard key={node.id} node={node} depth={0} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
