import { COMMENT_SCHEMA, MAX_BODY_LENGTH, PROTOCOL_NAME, SIGNATURE_DOMAIN } from "./constants.js";
import { assertNoNewlines, computeTargetHash, normalizeTargetId } from "./target.js";

const ISO_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/;

export function generateNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function buildUnsignedComment(input) {
  const body = String(input.body || "").trim();
  if (!body) throw new Error("Comment body cannot be empty");
  if (body.length > MAX_BODY_LENGTH) {
    throw new Error(`Comment body exceeds ${MAX_BODY_LENGTH} characters`);
  }
  const author = String(input.author || "").trim();
  if (!author) throw new Error("Comment author wallet is required");
  assertNoNewlines("author", author);

  const client = String(input.client || "ratemyvideo-web").trim();
  assertNoNewlines("client", client);

  const parent = input.parent ? String(input.parent).trim() : null;
  if (parent) assertNoNewlines("parent", parent);

  const created_at = input.created_at ?? new Date().toISOString();
  if (!ISO_DATETIME_RE.test(created_at) || Number.isNaN(Date.parse(created_at))) {
    throw new Error("Invalid created_at timestamp");
  }
  const nonce = input.nonce ?? generateNonce();
  assertNoNewlines("nonce", nonce);

  const target_hash = await computeTargetHash(input.target.type, input.target.id);
  return {
    protocol: PROTOCOL_NAME,
    schema: COMMENT_SCHEMA,
    author,
    target: {
      type: input.target.type,
      id: normalizeTargetId(input.target.type, input.target.id),
    },
    target_hash,
    parent,
    body,
    body_format: input.body_format ?? "plain_text",
    created_at,
    nonce,
    client,
  };
}

export async function buildSignatureMessageAsync(comment) {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Web Crypto API unavailable (HTTPS or localhost required)");
  }
  const data = new TextEncoder().encode(comment.body);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  const bodyHash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return [
    SIGNATURE_DOMAIN,
    comment.schema,
    comment.author,
    comment.target_hash,
    comment.parent ?? "",
    bodyHash,
    comment.created_at,
    comment.nonce,
    comment.client,
  ].join("\n");
}

export function attachSignature(comment, signature) {
  return { ...comment, signature };
}
