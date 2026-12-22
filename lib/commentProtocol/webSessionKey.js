import { Keypair } from "@solana/web3.js";
import { createKeyPairFromBytes, getBase58Decoder, signBytes } from "@solana/kit";
import { getCommentProtocolApiBase, PROTOCOL_NAME } from "./constants.js";
import { generateNonce } from "./canonical-comment.js";

export const WEB_DELEGATED_SESSION_STORAGE_KEY = "rmv_cp_web_delegated_session_v1";
export const VOTE_SCHEMA = "vote.v1";
export const VOTE_SIGNATURE_DOMAIN = "COMMENT_PROTOCOL_VOTE_V1";

let inFlightMint = null;

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function loadCachedSession(expectedOwnerId) {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(WEB_DELEGATED_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed.ownerId !== "string" ||
      parsed.ownerId !== expectedOwnerId ||
      typeof parsed.sessionToken !== "string" ||
      typeof parsed.pubkey !== "string" ||
      typeof parsed.secretKeyBase64 !== "string" ||
      typeof parsed.expiresAt !== "string"
    ) {
      window.sessionStorage.removeItem(WEB_DELEGATED_SESSION_STORAGE_KEY);
      return null;
    }
    if (Date.parse(parsed.expiresAt) <= Date.now() + 60_000) {
      window.sessionStorage.removeItem(WEB_DELEGATED_SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearWebDelegatedSession() {
  inFlightMint = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(WEB_DELEGATED_SESSION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Generates an ephemeral Ed25519 keypair once per browser session (bound to `ownerId`)
 * and registers it with the authenticated Privy user via Comment Protocol's
 * `/api/v1/extension/session`, enabling silent 1-click commenting & ZK-verifiable voting
 * with zero wallet popups.
 */
export async function getOrCreateWebDelegatedSession(getAccessToken, ownerId) {
  if (!ownerId || typeof getAccessToken !== "function") return null;
  const cached = loadCachedSession(ownerId);
  if (cached) return cached;

  if (inFlightMint && inFlightMint.ownerId === ownerId) {
    return inFlightMint.promise;
  }

  const promise = (async () => {
    const privyToken = await getAccessToken().catch(() => null);
    if (!privyToken) return null;

    const kp = Keypair.generate();
    const pubkey = kp.publicKey.toBase58();
    const secretKeyBase64 = bytesToBase64(kp.secretKey);

    try {
      const baseUrl = getCommentProtocolApiBase().replace(/\/$/, "");
      const res = await fetch(`${baseUrl}/api/v1/extension/session`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${privyToken}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({ extPubkey: pubkey }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.sessionToken || !data?.expiresAt) return null;
      const session = {
        ownerId,
        sessionToken: data.sessionToken,
        expiresAt: data.expiresAt,
        pubkey,
        secretKeyBase64,
      };
      try {
        if (typeof window !== "undefined") {
          window.sessionStorage.setItem(WEB_DELEGATED_SESSION_STORAGE_KEY, JSON.stringify(session));
        }
      } catch {
        /* ignore private mode quota */
      }
      return session;
    } catch {
      return null;
    } finally {
      if (inFlightMint?.ownerId === ownerId) {
        inFlightMint = null;
      }
    }
  })();

  inFlightMint = { ownerId, promise };
  return promise;
}

export async function signWebSessionMessage(session, message) {
  const secretKey = base64ToBytes(session.secretKeyBase64);
  const cryptoKeyPair = await createKeyPairFromBytes(secretKey);
  const sigBytes = await signBytes(
    cryptoKeyPair.privateKey,
    new TextEncoder().encode(message),
  );
  return getBase58Decoder().decode(sigBytes);
}

/**
 * Signs a canonical Option 3 ZK-verifiable vote payload (`COMMENT_PROTOCOL_VOTE_V1` / `vote.v1`).
 */
export async function signWebVotePayload({
  session,
  commentId,
  commentCidHash,
  value,
  client = "ratemyvideo-web",
  createdAt = null,
  nonce = null,
}) {
  const created_at = createdAt || new Date().toISOString();
  const finalNonce = nonce || generateNonce();
  const finalClient = client || "ratemyvideo-web";

  const message = [
    VOTE_SIGNATURE_DOMAIN,
    VOTE_SCHEMA,
    session.pubkey,
    commentId,
    commentCidHash,
    String(value),
    created_at,
    finalNonce,
    finalClient,
  ].join("\n");

  const signature = await signWebSessionMessage(session, message);

  return {
    protocol: PROTOCOL_NAME,
    schema: VOTE_SCHEMA,
    voter: session.pubkey,
    comment_id: commentId,
    comment_cid_hash: commentCidHash,
    value,
    created_at,
    nonce: finalNonce,
    client: finalClient,
    signature,
  };
}
