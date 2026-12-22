import bs58 from "bs58";
import { getPublicKeyFromAddress, verifySignature } from "@solana/kit";
import {
  CONTENT_ADDRESSED_COMMENT_ID_RE,
  CUSTOM_INDEXER_STORAGE_KEY,
  SIGNATURE_DOMAIN,
  loadCustomIndexerOrigin,
  safeArweaveUrl,
  saveCustomIndexerOrigin,
} from "./constants.js";

export { CUSTOM_INDEXER_STORAGE_KEY, loadCustomIndexerOrigin, saveCustomIndexerOrigin };

const HEX_32_RE = CONTENT_ADDRESSED_COMMENT_ID_RE;

export const WATCHDOG_POSTS_STORAGE_KEY = "rmv_cp_watchdog_posts_v1";
const MAX_WATCHDOG_ENTRIES = 30;
const WATCHDOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function decodeBase58(input) {
  if (!input || typeof input !== "string") return null;
  try {
    return bs58.decode(input.trim());
  } catch {
    return null;
  }
}

function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || !HEX_32_RE.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256Bytes(data) {
  const buf = new Uint8Array(data.byteLength);
  buf.set(data);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return new Uint8Array(digest);
}

async function sha256HexUtf8(text) {
  const bytes = await sha256Bytes(new TextEncoder().encode(text));
  return bytesToHex(bytes);
}

/**
 * Verifies an Ed25519 detached signature against a Solana/base58 public key using `@solana/kit`
 * (WebCrypto Ed25519 — works in modern browsers & Node 20+ with zero extra dependencies).
 */
export async function verifyEd25519Message(pubkeyBase58, signatureBase58, message) {
  if (!pubkeyBase58 || !signatureBase58 || typeof message !== "string") return false;
  const pubBytes = decodeBase58(pubkeyBase58);
  const sigBytes = decodeBase58(signatureBase58);
  if (!pubBytes || pubBytes.length !== 32 || !sigBytes || sigBytes.length !== 64) {
    return false;
  }
  try {
    const publicKey = await getPublicKeyFromAddress(pubkeyBase58.trim());
    return await verifySignature(publicKey, sigBytes, new TextEncoder().encode(message));
  } catch {
    return false;
  }
}

/**
 * Verifies an RFC-6962 Merkle inclusion proof locally using WebCrypto SHA-256.
 * Internal nodes hash `0x01 || left(32B) || right(32B)`.
 */
export async function verifyMerkleProofLocally(leafHex, leafIndex, proof, rootHex) {
  if (
    typeof leafHex !== "string" ||
    typeof rootHex !== "string" ||
    !HEX_32_RE.test(leafHex) ||
    !HEX_32_RE.test(rootHex) ||
    !Number.isInteger(leafIndex) ||
    leafIndex < 0 ||
    !Array.isArray(proof)
  ) {
    return false;
  }
  let computed = hexToBytes(leafHex);
  if (!computed) return false;
  let idx = leafIndex;
  for (const sibHex of proof) {
    const sibling = hexToBytes(sibHex);
    if (!sibling) return false;
    const combined = new Uint8Array(1 + 32 + 32);
    combined[0] = 0x01;
    if (idx % 2 === 0) {
      combined.set(computed, 1);
      combined.set(sibling, 33);
    } else {
      combined.set(sibling, 1);
      combined.set(computed, 33);
    }
    computed = await sha256Bytes(combined);
    idx = Math.floor(idx / 2);
  }
  if (idx !== 0) return false;
  return bytesToHex(computed) === rootHex;
}

/**
 * Cryptographically verifies a Comment Protocol comment locally in the browser:
 * 1. Reconstructs the Protocol v1 signing message and checks the Ed25519 signature.
 * 2. When anchored with Merkle proof metadata, verifies the RFC-6962 inclusion proof via WebCrypto.
 * 3. Flags content-addressed `commentId` status (`sha256(canonicalJson)`), Arweave DA, and L1 Force-Include.
 */
export async function verifyCommentLocally(node) {
  const idStr = String(node?.id || "");
  const contentAddressed = HEX_32_RE.test(idStr);
  const hasSigFields = Boolean(
    node?.signature &&
      node?.authorWallet &&
      node?.targetHash &&
      node?.nonce &&
      node?.client &&
      (node?.signedCreatedAt || node?.createdAt),
  );

  let sigValid = null;
  if (hasSigFields && typeof globalThis.crypto !== "undefined" && globalThis.crypto.subtle) {
    try {
      const bodyHash = await sha256HexUtf8(String(node.body || ""));
      const candidates = [
        ...new Set(
          [node.signedCreatedAt, node.createdAt].filter(
            (v) => typeof v === "string" && v.length > 0,
          ),
        ),
      ];
      sigValid = false;
      for (const ts of candidates) {
        const msg = [
          SIGNATURE_DOMAIN,
          "comment.v1",
          node.authorWallet,
          node.targetHash,
          node.parentId ?? "",
          bodyHash,
          ts,
          node.nonce,
          node.client,
        ].join("\n");
        if (await verifyEd25519Message(node.authorWallet, node.signature, msg)) {
          sigValid = true;
          break;
        }
      }
    } catch {
      sigValid = false;
    }
  }

  let merkleValid = null;
  const leafHex = node?.leafHash || node?.cidHash || "";
  if (
    typeof globalThis.crypto !== "undefined" &&
    globalThis.crypto.subtle &&
    node?.merkleRoot &&
    leafHex &&
    typeof node?.leafIndex === "number" &&
    Array.isArray(node?.merkleProof)
  ) {
    merkleValid = await verifyMerkleProofLocally(
      leafHex,
      node.leafIndex,
      node.merkleProof,
      node.merkleRoot,
    );
  }

  if (sigValid === false || merkleValid === false) {
    const reasons = [
      sigValid === false ? "Ed25519 signature invalid" : null,
      merkleValid === false ? "Merkle proof invalid" : null,
    ].filter(Boolean);
    return {
      status: "tampered",
      sigValid,
      merkleValid,
      contentAddressed,
      summary: `Local verification failed: ${reasons.join(" · ")}`,
    };
  }

  if (sigValid === true) {
    const parts = [
      "Ed25519 signature verified in browser",
      merkleValid === true ? "RFC-6962 Merkle proof verified" : null,
      contentAddressed ? "Content-addressed ID" : null,
      node?.arweaveTxId ? "Permanent Arweave DA" : null,
      node?.source === "solana_force_include" ? "L1 Force-Included" : null,
    ].filter(Boolean);
    return {
      status: "verified",
      sigValid,
      merkleValid,
      contentAddressed,
      summary: parts.join(" · "),
    };
  }

  return {
    status: "legacy",
    sigValid: null,
    merkleValid,
    contentAddressed,
    summary: "Indexer record (missing signature fields for local Ed25519 check)",
  };
}

/**
 * Recursively verifies a tree of Comment Protocol nodes locally in the browser
 * and attaches `localVerification` and validated `arweaveUrl`.
 */
export async function verifyProtocolTreeLocally(nodes) {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  return Promise.all(
    nodes.map(async (node) => {
      const replies = Array.isArray(node.replies)
        ? await verifyProtocolTreeLocally(node.replies)
        : [];
      const localVerification = await verifyCommentLocally(node);
      const arweaveUrl = safeArweaveUrl(node.arweaveTxId, node.arweaveUrl);
      return {
        ...node,
        ...(arweaveUrl ? { arweaveUrl } : {}),
        localVerification,
        replies,
      };
    }),
  );
}

export function loadWatchdogPosts() {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(WATCHDOG_POSTS_STORAGE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const cutoff = Date.now() - WATCHDOG_TTL_MS;
    return list.filter(
      (r) =>
        r &&
        typeof r.id === "string" &&
        typeof r.targetHash === "string" &&
        typeof r.postedAt === "number" &&
        r.postedAt >= cutoff &&
        Boolean(r.signedComment?.signature),
    );
  } catch {
    return [];
  }
}

export function recordWatchdogPost(record) {
  if (typeof window === "undefined" || !record?.id) return;
  try {
    const prev = loadWatchdogPosts();
    const deduped = [record, ...prev.filter((p) => p.id !== record.id)].slice(
      0,
      MAX_WATCHDOG_ENTRIES,
    );
    window.localStorage.setItem(WATCHDOG_POSTS_STORAGE_KEY, JSON.stringify(deduped));
  } catch {
    /* ignore storage quota issues */
  }
}

export function removeWatchdogPost(commentId) {
  if (typeof window === "undefined" || !commentId) return;
  try {
    const prev = loadWatchdogPosts();
    const filtered = prev.filter((p) => p.id !== commentId);
    window.localStorage.setItem(WATCHDOG_POSTS_STORAGE_KEY, JSON.stringify(filtered));
  } catch {
    /* ignore storage quota issues */
  }
}
