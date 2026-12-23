"use client";

import { useEffect, useMemo, useState } from "react";
import { Connection, Transaction } from "@solana/web3.js";
import {
  useSignAndSendTransaction,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import {
  computeTargetHashAsync,
  loadWatchdogPosts,
  removeWatchdogPost,
} from "@commentzrus/protocol-sdk/browser";
import {
  ingestForceIncludeTx,
  prepareForceIncludeComment,
} from "@/lib/commentProtocol/adapter.js";
import { sendPrivySolanaTransaction } from "@/lib/solana/privySolana.js";
import { browserSolanaRpcUrl, waitForSolanaTxConfirmed } from "@/lib/usdc/escrow.js";

const HAS_PRIVY = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());

function collectCommentIds(nodes, out = new Set()) {
  for (const n of nodes || []) {
    if (n?.id) out.add(n.id);
    if (Array.isArray(n?.replies) && n.replies.length > 0) {
      collectCommentIds(n.replies, out);
    }
  }
  return out;
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function detectInjectedSolanaProvider() {
  if (typeof window === "undefined") return null;
  if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
  if (window.backpack?.solana) return window.backpack.solana;
  if (window.solflare?.isSolflare) return window.solflare;
  if (window.solana) return window.solana;
  return null;
}

export function ForceIncludeWatchdogBar(props) {
  if (!HAS_PRIVY) {
    return (
      <ForceIncludeWatchdogBarInner
        {...props}
        solanaWallets={[]}
        signAndSendTransaction={null}
      />
    );
  }
  return <ForceIncludeWatchdogBarPrivy {...props} />;
}

function ForceIncludeWatchdogBarPrivy(props) {
  const { wallets: solanaWallets } = useSolanaWallets();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  return (
    <ForceIncludeWatchdogBarInner
      {...props}
      solanaWallets={solanaWallets}
      signAndSendTransaction={signAndSendTransaction}
    />
  );
}

function ForceIncludeWatchdogBarInner({
  targetUrl = "",
  loadedComments = [],
  threadLoaded = false,
  filterIsAll = true,
  onIngested = null,
  solanaWallets = [],
  signAndSendTransaction = null,
}) {
  const [targetHash, setTargetHash] = useState("");
  const [watchdogPosts, setWatchdogPosts] = useState([]);
  const [working, setWorking] = useState(false);
  const [prepared, setPrepared] = useState(null);
  const [manualTxSig, setManualTxSig] = useState("");
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [ingestedTxSig, setIngestedTxSig] = useState("");

  useEffect(() => {
    let cancelled = false;
    void loadWatchdogPosts()
      .then((posts) => {
        if (!cancelled) setWatchdogPosts(posts);
      })
      .catch(() => {
        if (!cancelled) setWatchdogPosts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [loadedComments]);

  useEffect(() => {
    if (!targetUrl) {
      setTargetHash("");
      return undefined;
    }
    let cancelled = false;
    void (async () => {
      try {
        const hash = await computeTargetHashAsync("url", targetUrl);
        if (!cancelled) setTargetHash(hash);
      } catch {
        if (!cancelled) setTargetHash("");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [targetUrl]);

  const missingPosts = useMemo(() => {
    if (!threadLoaded || !filterIsAll || !targetHash || watchdogPosts.length === 0) {
      return [];
    }
    const loadedIds = collectCommentIds(loadedComments);
    return watchdogPosts.filter(
      (rec) => rec.targetHash === targetHash && !loadedIds.has(rec.id),
    );
  }, [threadLoaded, filterIsAll, targetHash, watchdogPosts, loadedComments]);

  if (missingPosts.length === 0 && !ingestedTxSig) {
    return null;
  }

  const activeRecord = missingPosts[0] || null;

  async function handleForceInclude(record) {
    if (!record || working) return;
    setWorking(true);
    setErrorMsg("");
    setStatusMsg("Preparing compact Solana SPL Memo v2 payload…");
    try {
      const injected = detectInjectedSolanaProvider();
      const privySol = solanaWallets?.[0] || null;

      let feePayer = null;
      if (injected) {
        try {
          const resp = await injected.connect({ onlyIfTrusted: false });
          feePayer = resp?.publicKey?.toString?.() || injected.publicKey?.toString?.() || null;
        } catch {
          feePayer = null;
        }
      }
      if (!feePayer && privySol?.address) {
        feePayer = privySol.address;
      }

      const prep = await prepareForceIncludeComment({
        comment: record.signedComment,
        feePayer,
      });
      setPrepared(prep);

      // Direct 1-click broadcast if we received an unsigned Solana L1 Memo tx and have a signer
      if (prep.unsignedTxBase64 && (injected || (privySol && signAndSendTransaction))) {
        try {
          setStatusMsg("Sign the Solana L1 Memo transaction in your wallet…");
          const tx = Transaction.from(base64ToUint8Array(prep.unsignedTxBase64));
          const conn = new Connection(browserSolanaRpcUrl(), "confirmed");
          let txSig = "";

          if (injected && feePayer && (!privySol || feePayer !== privySol.address)) {
            if (typeof injected.signAndSendTransaction === "function") {
              const sent = await injected.signAndSendTransaction(tx);
              txSig = typeof sent === "string" ? sent : sent?.signature || "";
            } else if (typeof injected.signTransaction === "function") {
              const signedTx = await injected.signTransaction(tx);
              txSig = await conn.sendRawTransaction(signedTx.serialize(), {
                skipPreflight: false,
              });
            }
          } else if (privySol && signAndSendTransaction) {
            txSig = await sendPrivySolanaTransaction({
              signAndSendTransaction,
              transaction: tx,
              wallet: privySol,
            });
          }

          if (txSig) {
            setStatusMsg("Confirming Solana L1 transaction…");
            await waitForSolanaTxConfirmed(conn, txSig, 25_000);
            setStatusMsg("Ingesting force-included comment from Solana L1…");
            await ingestForceIncludeTx(txSig);
            const remaining = await removeWatchdogPost(record.id);
            setWatchdogPosts(remaining);
            setPrepared(null);
            setIngestedTxSig(txSig);
            setStatusMsg("");
            onIngested?.();
            return;
          }
        } catch (walletErr) {
          setErrorMsg(
            `Wallet broadcast skipped: ${walletErr?.message || "cancelled"}. You can still broadcast the SPL Memo below and paste the TX signature.`,
          );
          setStatusMsg("");
          return;
        }
      }

      setStatusMsg(
        `Prepared ${prep.memoBytes}B SPL Memo payload. Broadcast to Solana with inbox key ${String(prep.inboxAddress || "").slice(0, 8)}… and paste the TX signature below.`,
      );
    } catch (err) {
      setErrorMsg(err?.message || "Failed to prepare force-include payload.");
      setStatusMsg("");
    } finally {
      setWorking(false);
    }
  }

  async function handleManualIngest() {
    const sig = manualTxSig.trim();
    if (!sig || working) return;
    setWorking(true);
    setErrorMsg("");
    setStatusMsg("Verifying Solana L1 transaction and ingesting…");
    try {
      await ingestForceIncludeTx(sig);
      const remaining = activeRecord
        ? await removeWatchdogPost(activeRecord.id)
        : await loadWatchdogPosts();
      setWatchdogPosts(remaining);
      setPrepared(null);
      setManualTxSig("");
      setIngestedTxSig(sig);
      setStatusMsg("");
      onIngested?.();
    } catch (err) {
      setErrorMsg(err?.message || "Failed to ingest force-include TX.");
      setStatusMsg("");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div
      style={{
        marginBottom: "0.85rem",
        padding: "0.75rem 0.95rem",
        borderRadius: 14,
        border: "1px solid rgba(245, 158, 11, 0.38)",
        background: "linear-gradient(135deg, rgba(255, 251, 235, 0.96) 0%, rgba(254, 243, 199, 0.72) 100%)",
        color: "#78350f",
        fontSize: "0.83rem",
      }}
    >
      {ingestedTxSig ? (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <strong>⚡ Comment force-included on Solana L1!</strong>
          <a
            href={`https://solscan.io/tx/${encodeURIComponent(ingestedTxSig)}`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: "#0369a1", fontWeight: 700 }}
          >
            View Solana TX ({ingestedTxSig.slice(0, 8)}…) ↗
          </a>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => setIngestedTxSig("")}
          >
            Dismiss
          </button>
        </div>
      ) : activeRecord ? (
        <div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <div>
              <strong>⚡ Watchdog alert:</strong> Your signed comment (
              <code>{activeRecord.id.slice(0, 10)}…</code>) is missing from this indexer view.
              <div style={{ fontSize: "0.78rem", opacity: 0.88, marginTop: 2 }}>
                “{activeRecord.bodyPreview}”
              </div>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={working}
                onClick={() => handleForceInclude(activeRecord)}
              >
                {working ? "Working…" : "⚡ 1-Click Force-Include on Solana L1"}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-secondary"
                disabled={working}
                onClick={() => {
                  void removeWatchdogPost(activeRecord.id).then((remaining) => {
                    setWatchdogPosts(remaining);
                  });
                }}
              >
                Dismiss
              </button>
            </div>
          </div>

          {statusMsg ? (
            <p style={{ margin: "0.45rem 0 0", fontSize: "0.79rem", fontWeight: 600 }}>
              {statusMsg}
            </p>
          ) : null}
          {errorMsg ? (
            <p style={{ margin: "0.45rem 0 0", fontSize: "0.79rem", color: "#991b1b", fontWeight: 600 }}>
              {errorMsg}
            </p>
          ) : null}

          {prepared ? (
            <div
              style={{
                marginTop: "0.55rem",
                padding: "0.6rem 0.75rem",
                borderRadius: 10,
                background: "rgba(255, 255, 255, 0.85)",
                border: "1px solid rgba(245, 158, 11, 0.28)",
              }}
            >
              <div style={{ fontSize: "0.75rem", marginBottom: 4 }}>
                <strong>SPL Memo v2 payload ({prepared.memoBytes}B)</strong> · Inbox:{" "}
                <code>{prepared.inboxAddress}</code>
              </div>
              <pre
                style={{
                  margin: "0 0 0.5rem",
                  padding: "0.4rem 0.55rem",
                  borderRadius: 8,
                  background: "#0f2230",
                  color: "#d8f3dc",
                  fontSize: "0.72rem",
                  overflowX: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-all",
                }}
              >
                <code>{prepared.memoText}</code>
              </pre>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <input
                  type="text"
                  value={manualTxSig}
                  onChange={(e) => setManualTxSig(e.target.value)}
                  placeholder="Paste Solana L1 TX signature to ingest…"
                  style={{
                    flex: "1 1 220px",
                    padding: "0.35rem 0.6rem",
                    borderRadius: 999,
                    border: "1px solid rgba(108, 152, 178, 0.4)",
                    fontSize: "0.78rem",
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={working || !manualTxSig.trim()}
                  onClick={handleManualIngest}
                >
                  Ingest TX
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
