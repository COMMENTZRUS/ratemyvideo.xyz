import { NextResponse } from "next/server";
export {
  assertSafeWebhookUrl,
  isPrivateOrReservedIp,
  isSafeHttpUrl,
  isSafeVideoBlobUrl,
  publicReviewerHandle,
  sanitizeDisplayName,
} from "./validation.js";

/**
 * Safely parse JSON body and validate with a Zod schema.
 * Returns { ok: true, data } or { ok: false, response } (HTTP 400).
 */
export async function parseJsonBody(req, schema) {
  const contentType = String(req?.headers?.get?.("content-type") || "")
    .trim()
    .toLowerCase();
  if (contentType && !contentType.includes("application/json")) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Content-Type must be application/json" },
        { status: 415 },
      ),
    };
  }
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
  if (process.env.VERCEL === "1") {
    const vercelIp = req.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) return vercelIp;
  }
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

/**
 * Resolve allowed canonical origins for same-origin CSRF checks.
 */
function getAllowedSameOrigins(req) {
  const allowed = new Set();
  if (req?.url) {
    try {
      allowed.add(new URL(req.url).origin);
    } catch {
      // ignore invalid req.url
    }
  }
  const configured = String(
    process.env.NEXT_PUBLIC_RMV_PUBLIC_ORIGIN || process.env.NEXT_PUBLIC_APP_URL || "",
  ).trim();
  if (configured) {
    try {
      allowed.add(new URL(configured).origin);
    } catch {
      // ignore invalid configured origin
    }
  }
  return allowed;
}

/**
 * Validate Origin (or Sec-Fetch-Site: same-origin) against canonical origin for form/state-changing endpoints.
 * Rejects missing Origin unless Sec-Fetch-Site is explicitly "same-origin".
 * Returns { ok: true } or { ok: false, response } (HTTP 403).
 */
export function assertSameOriginMutation(req) {
  const allowedOrigins = getAllowedSameOrigins(req);
  const origin = String(req.headers.get("origin") || "").trim();
  const secFetchSite = String(req.headers.get("sec-fetch-site") || "")
    .trim()
    .toLowerCase();

  if (secFetchSite && secFetchSite !== "same-origin") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Cross-site request blocked" }, { status: 403 }),
    };
  }

  if (origin) {
    if (origin === "null" || !allowedOrigins.has(origin)) {
      return {
        ok: false,
        response: NextResponse.json({ error: "Invalid request origin" }, { status: 403 }),
      };
    }
    return { ok: true };
  }

  if (secFetchSite === "same-origin") {
    return { ok: true };
  }

  return {
    ok: false,
    response: NextResponse.json({ error: "Missing request origin" }, { status: 403 }),
  };
}

/**
 * Wrap an App Router API handler to map Postgres error codes and unexpected errors
 * into structured JSON responses without leaking stack traces.
 */
export function withApiErrorHandler(handler) {
  return async function wrappedApiHandler(req, context) {
    try {
      return await handler(req, context);
    } catch (err) {
      const code = err?.code;
      if (code === "22P02") {
        return NextResponse.json({ error: "Invalid identifier or parameter format" }, { status: 400 });
      }
      if (code === "23503") {
        return NextResponse.json({ error: "Referenced resource not found" }, { status: 404 });
      }
      if (code === "23505") {
        return NextResponse.json({ error: "Resource already exists" }, { status: 409 });
      }
      let path = "";
      try {
        path = req?.url ? new URL(req.url).pathname : "";
      } catch {
        path = "";
      }
      console.error("[rmv api error]", {
        path,
        code: code || undefined,
        message: err?.message || String(err),
      });
      return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
  };
}
