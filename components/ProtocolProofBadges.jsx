"use client";

import { safeArweaveUrl } from "@/lib/commentProtocol/constants";

function explorerClusterQuery() {
  const net = String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").toLowerCase();
  if (net === "mainnet" || net === "mainnet-beta") return "";
  if (net === "testnet") return "?cluster=testnet";
  const rpc = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").toLowerCase();
  if (rpc.includes("mainnet")) return "";
  if (rpc.includes("testnet")) return "?cluster=testnet";
  return "?cluster=devnet";
}

/**
 * Formats an ISO timestamp into a concise relative string ("just now", "5m ago", "2h ago", "3d ago").
 */
export function formatRelativeTime(iso) {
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

/**
 * Shared cryptographic & DA proof badges for Comment Protocol nodes.
 * Suppresses green on-chain / DA trust badges whenever local verification reports `tampered`.
 */
export function ProtocolProofBadges({
  node,
  linkedReview = null,
  localVerification = null,
  fontSize = "0.73rem",
}) {
  if (!node) return null;

  const localVer = localVerification || node.localVerification || null;
  const isTampered = localVer?.status === "tampered";

  const nodeCommitTx =
    typeof node.commitTxSignature === "string" ? node.commitTxSignature.trim() : "";
  const linkedCommitTx = String(
    linkedReview?.solanaCommitTx || linkedReview?.solana_commit_tx || "",
  ).trim();
  const commitTx = nodeCommitTx || linkedCommitTx;
  const verifiedOnChain = Boolean(node.verifiedOnChain || commitTx);

  // Comment Protocol Merkle batch anchors (node.commitTxSignature) are committed on Solana mainnet.
  const solscanHref = commitTx
    ? `https://solscan.io/tx/${encodeURIComponent(commitTx)}${nodeCommitTx ? "" : explorerClusterQuery()}`
    : "";
  const proofHref = node.id
    ? `/api/comment-protocol/api/v1/comment/${encodeURIComponent(node.id)}/proof`
    : "";
  const arweaveUrl = safeArweaveUrl(node.arweaveTxId, node.arweaveUrl);
  const cleanForceTx =
    typeof node.forceIncludeTxSig === "string" ? node.forceIncludeTxSig.trim() : "";
  const isForceIncluded = node.source === "solana_force_include" || Boolean(cleanForceTx);
  const ipfsCid = String(
    node.cid || linkedReview?.protocolCid || linkedReview?.protocol_cid || "",
  ).trim();

  return (
    <>
      {localVer?.status === "verified" ? (
        <span
          className="badge badge--ok"
          title={localVer.summary}
          style={{ fontSize }}
        >
          ✓ Verified locally
        </span>
      ) : isTampered ? (
        <span
          className="badge badge--warn"
          title={localVer.summary}
          style={{ fontSize, color: "#991b1b" }}
        >
          ⚠ Unverified
        </span>
      ) : localVer?.status === "legacy" ? (
        <span
          className="badge"
          title={localVer.summary || "Unsigned legacy indexer record"}
          style={{ fontSize, opacity: 0.85 }}
        >
          Unsigned legacy
        </span>
      ) : null}

      {!isTampered && commitTx ? (
        <a
          href={solscanHref}
          target="_blank"
          rel="noopener noreferrer"
          className="badge badge--ok"
          title={`Verified on Solana (${commitTx})`}
          style={{ textDecoration: "none", fontSize }}
        >
          ✓ Solana ({commitTx.slice(0, 8)}…) ↗
        </a>
      ) : !isTampered && verifiedOnChain ? (
        proofHref ? (
          <a
            href={proofHref}
            target="_blank"
            rel="noopener noreferrer"
            className="badge badge--ok"
            title="View Comment Protocol Merkle inclusion proof"
            style={{ textDecoration: "none", fontSize }}
          >
            ✓ On-chain proof
          </a>
        ) : (
          <span className="badge badge--ok" style={{ fontSize }}>
            ✓ On-chain proof
          </span>
        )
      ) : null}

      {!isTampered && arweaveUrl ? (
        <a
          href={arweaveUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="badge badge--ok"
          title="Permanent Arweave DA artifact"
          style={{ textDecoration: "none", fontSize }}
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
            style={{ textDecoration: "none", fontSize }}
          >
            ⚡ L1 Force-Included ↗
          </a>
        ) : (
          <span className="badge badge--warn" style={{ fontSize }}>
            ⚡ L1 Force-Included
          </span>
        )
      ) : null}

      {!isTampered && ipfsCid ? (
        <a
          href={`https://ipfs.io/ipfs/${encodeURIComponent(ipfsCid)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="badge"
          title={`Pinned on IPFS (${ipfsCid})`}
          style={{ textDecoration: "none", fontSize }}
        >
          ✓ IPFS
        </a>
      ) : null}
    </>
  );
}
