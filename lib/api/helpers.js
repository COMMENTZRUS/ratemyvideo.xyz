import { NextResponse } from "next/server";
export {
  assertSafeWebhookUrl,
  isSafeHttpUrl,
  isSafeVideoBlobUrl,
  publicReviewerHandle,
} from "./validation.js";

/**
 * Safely parse JSON body and validate with a Zod schema.
 * Returns { ok: true, data } or { ok: false, response } (HTTP 400).
 */
export async function parseJsonBody(req, schema) {
  let raw;
  try {
    raw = await req.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid JSON request body" }, { status: 400 }),
    };
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const first = parsed.error.issues?.[0];
    const detail = first
      ? `${first.path?.length ? `${first.path.join(".")}: ` : ""}${first.message}`
      : "Invalid request payload";
    return {
      ok: false,
      response: NextResponse.json({ error: detail }, { status: 400 }),
    };
  }
  return { ok: true, data: parsed.data };
}

/**
 * Extract client IP preferring trusted proxy headers (Vercel) over spoofable leftmost XFF.
 */
export function getClientIp(req) {
  const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelIp) return vercelIp;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return "unknown";
}

/** Build a rate-limit key anchored to userId when authenticated, or client IP otherwise. */
export function rateLimitKey(req, prefix, userId = "") {
  if (userId) return `${prefix}:u:${userId}`;
  return `${prefix}:ip:${getClientIp(req)}`;
}
