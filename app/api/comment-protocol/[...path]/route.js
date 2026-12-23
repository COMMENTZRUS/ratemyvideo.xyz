import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";

const MAX_PROXY_BODY_BYTES = 256 * 1024;
const ALLOWED_FORWARD_HEADERS = ["authorization", "content-type", "accept"];

function resolveCanonicalCommentProtocolOrigin() {
  const raw = String(
    process.env.COMMENT_PROTOCOL_API_URL ||
      process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ||
      "https://www.commentprotocol.com",
  )
    .trim()
    .replace(/\/$/, "");
  try {
    const parsed = new URL(raw);
    if (parsed.hostname === "commentprotocol.com") {
      parsed.hostname = "www.commentprotocol.com";
    }
    const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
    if (parsed.protocol !== "https:" && !isLocal) {
      return "https://www.commentprotocol.com";
    }
    return parsed.origin;
  } catch {
    return "https://www.commentprotocol.com";
  }
}

function buildSafeUpstreamUrl(segments, search, canonicalOrigin) {
  if (!Array.isArray(segments) || segments.length < 3) return null;
  if (segments[0] !== "api" || segments[1] !== "v1") return null;

  for (const seg of segments) {
    const clean = String(seg || "");
    if (!clean || clean === "." || clean === ".." || clean.includes("/") || clean.includes("\\")) {
      return null;
    }
    try {
      const decoded = decodeURIComponent(clean);
      if (decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
        return null;
      }
    } catch {
      return null;
    }
  }

  const joinedPath = `/${segments.map((s) => encodeURIComponent(String(s))).join("/")}`;
  try {
    const upstream = new URL(`${joinedPath}${search || ""}`, canonicalOrigin);
    if (upstream.origin !== canonicalOrigin) return null;
    if (!upstream.pathname.startsWith("/api/v1/")) return null;
    return upstream;
  } catch {
    return null;
  }
}

async function handleProxy(req, context) {
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_cp_proxy"),
    180,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const params = await context.params;
  const canonicalOrigin = resolveCanonicalCommentProtocolOrigin();
  const reqUrl = new URL(req.url);
  const upstreamUrl = buildSafeUpstreamUrl(params?.path, reqUrl.search, canonicalOrigin);

  if (!upstreamUrl) {
    return NextResponse.json(
      { error: "Forbidden Comment Protocol proxy path" },
      { status: 403 },
    );
  }

  const forwardHeaders = new Headers();
  for (const name of ALLOWED_FORWARD_HEADERS) {
    const val = req.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  if (!forwardHeaders.has("accept")) {
    forwardHeaders.set("accept", "application/json");
  }

  let body;
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
    const contentLen = Number(req.headers.get("content-length") || 0);
    if (Number.isFinite(contentLen) && contentLen > MAX_PROXY_BODY_BYTES) {
      return NextResponse.json({ error: "Request body too large" }, { status: 413 });
    }
    const buf = await req.arrayBuffer();
    if (buf.byteLength > MAX_PROXY_BODY_BYTES) {
      return NextResponse.json({ error: "Request body too large" }, { status: 413 });
    }
    if (buf.byteLength > 0) {
      body = buf;
    }
  }

  let upstreamRes;
  try {
    upstreamRes = await fetch(upstreamUrl.toString(), {
      method: req.method,
      headers: forwardHeaders,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return NextResponse.json(
      { error: "Comment Protocol upstream request failed" },
      { status: 502 },
    );
  }

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    return NextResponse.json(
      { error: "Unexpected redirect from Comment Protocol upstream" },
      { status: 502 },
    );
  }

  if (upstreamRes.status === 204) {
    return new NextResponse(null, {
      status: 204,
      headers: {
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  }

  const upstreamContentType = (upstreamRes.headers.get("content-type") || "").toLowerCase();
  const isHtml =
    upstreamContentType.includes("text/html") ||
    upstreamContentType.includes("application/xhtml");
  const isJson =
    upstreamContentType.includes("application/json") ||
    upstreamContentType.includes("+json");

  if (isHtml || !isJson) {
    return NextResponse.json(
      { error: "Comment Protocol upstream returned non-JSON response" },
      {
        status: 502,
        headers: {
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const text = await upstreamRes.text();
  return new NextResponse(text, {
    status: upstreamRes.status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(req, context) {
  return handleProxy(req, context);
}

export async function POST(req, context) {
  return handleProxy(req, context);
}

export async function PATCH(req, context) {
  return handleProxy(req, context);
}

export async function DELETE(req, context) {
  return handleProxy(req, context);
}

export async function OPTIONS(req, context) {
  const params = await context.params;
  const canonicalOrigin = resolveCanonicalCommentProtocolOrigin();
  const upstreamUrl = buildSafeUpstreamUrl(params?.path, "", canonicalOrigin);
  if (!upstreamUrl) {
    return NextResponse.json(
      { error: "Forbidden Comment Protocol proxy path" },
      { status: 403 },
    );
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      Allow: "GET, POST, PATCH, DELETE, OPTIONS",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
