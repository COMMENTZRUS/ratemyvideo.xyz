import { COMMENT_SCHEMA, PROTOCOL_NAME, SIGNATURE_DOMAIN } from "./constants";
import { computeTargetHash, normalizeTargetId } from "./target";

export function generateNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function buildUnsignedComment(input) {
  const body = input.body.trim();
  const created_at = input.created_at ?? new Date().toISOString();
  const nonce = input.nonce ?? generateNonce();
  const target_hash = await computeTargetHash(input.target.type, input.target.id);
  return {
    protocol: PROTOCOL_NAME,
    schema: COMMENT_SCHEMA,
    author: input.author,
    target: {
      type: input.target.type,
      id: normalizeTargetId(input.target.type, input.target.id),
    },
    target_hash,
    parent: input.parent ?? null,
    body,
    body_format: input.body_format ?? "plain_text",
    created_at,
    nonce,
    client: input.client,
  };
}

export async function buildSignatureMessageAsync(comment) {
  const data = new TextEncoder().encode(comment.body);
  const digest = await crypto.subtle.digest("SHA-256", data);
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
