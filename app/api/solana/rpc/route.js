import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  getPublicSolanaRpcUrl,
  getSolanaNetwork,
  getSolanaRpcUrl,
  redactRpcApiKey,
} from "@/lib/solana/config.js";

export const maxDuration = 60;

const MAX_BODY_BYTES = 32 * 1024; // 32 KB
const MAX_BATCH_SIZE = 3;

const AUTH_REQUIRED_METHODS = new Set(["sendTransaction", "simulateTransaction"]);

const ALLOWED_METHODS = new Set([
  "getLatestBlockhash",
  "getRecentBlockhash",
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountsByOwner",
  "getParsedTokenAccountsByOwner",
  "getTokenAccountBalance",
  "getSignatureStatuses",
  "getTransaction",
  "getParsedTransaction",
  "sendTransaction",
  "simulateTransaction",
  "getFeeForMessage",
  "getMinimumBalanceForRentExemption",
  "getSlot",
  "getBlockHeight",
  "getEpochInfo",
]);

function getAllowedSameOrigins(req) {
  const origins = new Set();
  try {
    const u = new URL(req.url);
    if (u.origin && u.origin !== "null") origins.add(u.origin.toLowerCase());
  } catch {
    // ignore
  }
  const forwardedHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "")
    .split(",")[0]
    .trim();
  const forwardedProto = (req.headers.get("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (forwardedHost && /^[a-z0-9.-]+(:\d+)?$/i.test(forwardedHost)) {
    const proto = forwardedProto === "http" ? "http" : "https";
    origins.add(`${proto}://${forwardedHost.toLowerCase()}`);
    if (proto === "https" && process.env.NODE_ENV !== "production") {
      origins.add(`http://${forwardedHost.toLowerCase()}`);
    }
  }
  const configuredAppUrl = String(process.env.NEXT_PUBLIC_APP_URL || "").trim();
  if (configuredAppUrl) {
    try {
      const appOrigin = new URL(configuredAppUrl).origin.toLowerCase();
      if (appOrigin && appOrigin !== "null") origins.add(appOrigin);
    } catch {
      // ignore
    }
  }
  return origins;
}

function isVerifiedSameOrigin(req) {
  const allowed = getAllowedSameOrigins(req);
  if (allowed.size === 0) return false;

  const originHeader = String(req.headers.get("origin") || "").trim();
  if (originHeader) {
    try {
      return allowed.has(new URL(originHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  const refererHeader = String(req.headers.get("referer") || "").trim();
  if (refererHeader) {
    try {
      return allowed.has(new URL(refererHeader).origin.toLowerCase());
    } catch {
      return false;
    }
  }

  return false;
}

function getUpstreamRpcCandidates(hasSession) {
  const primary = hasSession ? getSolanaRpcUrl() : getPublicSolanaRpcUrl();
  const net = getSolanaNetwork();
  const fallbacks =
    net === "mainnet-beta"
      ? [
          "https://api.mainnet-beta.solana.com",
          "https://solana-rpc.publicnode.com",
          "https://rpc.ankr.com/solana",
        ]
      : ["https://api.devnet.solana.com"];
  return [...new Set([primary, ...fallbacks].filter(Boolean))];
}

function sanitizedRpcErrorBody(status, id = null) {
  let message = "Solana RPC upstream unavailable";
  let code = -32000;
  if (status === 429) {
    message = "Solana RPC rate limit reached — please retry shortly";
    code = 429;
  } else if (status === 400) {
    message = "Invalid Solana RPC request";
    code = -32600;
  } else if (status === 401 || status === 403) {
    message = "Solana RPC upstream rejected the request";
    code = -32001;
  }
  return JSON.stringify({
    jsonrpc: "2.0",
    error: { code, message },
    id,
  });
}

/**
 * Same-origin server-side Solana JSON-RPC proxy.
 * Prevents browser CORS / 403 "Access forbidden" errors from Solana Foundation's public Mainnet RPC
 * while keeping any private RPC API keys strictly server-side.
 */
export async function POST(req) {
  const session = await getSession();
  const hasSession = Boolean(session?.userId);
  if (!hasSession && !isVerifiedSameOrigin(req)) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized RPC request" }, id: null },
      { status: 403 },
    );
  }

  const limit = hasSession ? 120 : 60;
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_sol_rpc", session?.userId || ""), limit, 60_000))) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: 429, message: "Rate limit exceeded" }, id: null },
      { status: 429 },
    );
  }

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32600, message: "Request body exceeds 32KB limit" }, id: null },
      { status: 413 },
    );
  }

  let rawText = "";
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Failed to read request body" }, id: null },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32600, message: "Request body exceeds 32KB limit" }, id: null },
      { status: 413 },
    );
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Invalid JSON body" }, id: null },
      { status: 400 },
    );
  }

  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length === 0 || items.length > MAX_BATCH_SIZE) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32600, message: `Invalid JSON-RPC request (max batch size ${MAX_BATCH_SIZE})` },
        id: null,
      },
      { status: 400 },
    );
  }

  for (const item of items) {
    const method = String(item?.method || "");
    if (!item || typeof item !== "object" || !ALLOWED_METHODS.has(method)) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not allowed: ${method.slice(0, 64)}` },
          id: item?.id ?? null,
        },
        { status: 403 },
      );
    }
    if (!hasSession && AUTH_REQUIRED_METHODS.has(method)) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: { code: -32001, message: "Authentication required for transaction submission" },
          id: item?.id ?? null,
        },
        { status: 401 },
      );
    }
  }

  const reqId = Array.isArray(payload) ? null : payload?.id ?? null;
  const candidates = getUpstreamRpcCandidates(hasSession);
  let lastStatus = 502;

  for (const url of candidates) {
    try {
      const upstream = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12_000),
      });
      const text = await upstream.text();
      if (upstream.ok) {
        // Ensure upstream returned valid JSON and redact any leaked API keys/secrets
        try {
          const safeText = redactRpcApiKey(text);
          JSON.parse(safeText);
          return new NextResponse(safeText, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        } catch {
          lastStatus = 502;
          continue;
        }
      }
      lastStatus = upstream.status;
      // Retry fallback RPC on 401 / 403 / 429 / 5xx
      if (
        upstream.status !== 401 &&
        upstream.status !== 403 &&
        upstream.status !== 429 &&
        upstream.status < 500
      ) {
        break;
      }
    } catch {
      // Never leak raw err.message or private RPC URLs/API keys to clients
      lastStatus = 504;
    }
  }

  const safeStatus = lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502;
  return new NextResponse(sanitizedRpcErrorBody(safeStatus, reqId), {
    status: safeStatus,
    headers: { "content-type": "application/json" },
  });
}
