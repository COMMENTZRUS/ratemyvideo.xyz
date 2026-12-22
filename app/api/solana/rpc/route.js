import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getSolanaNetwork, getSolanaRpcUrl } from "@/lib/solana/config.js";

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

function getUpstreamRpcCandidates() {
  const primary = getSolanaRpcUrl();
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

/**
 * Same-origin server-side Solana JSON-RPC proxy.
 * Prevents browser CORS / 403 "Access forbidden" errors from Solana Foundation's public Mainnet RPC
 * while keeping any private RPC API keys strictly server-side.
 */
export async function POST(req) {
  if (!checkRateLimit(rateLimitKey(req, "rmv_sol_rpc"), 180, 60_000)) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: 429, message: "Rate limit exceeded" }, id: null },
      { status: 429 },
    );
  }

  let payload;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32700, message: "Invalid JSON body" }, id: null },
      { status: 400 },
    );
  }

  const items = Array.isArray(payload) ? payload : [payload];
  if (items.length === 0 || items.length > 10) {
    return NextResponse.json(
      { jsonrpc: "2.0", error: { code: -32600, message: "Invalid JSON-RPC request" }, id: null },
      { status: 400 },
    );
  }

  for (const item of items) {
    if (!item || typeof item !== "object" || !ALLOWED_METHODS.has(String(item.method || ""))) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          error: { code: -32601, message: `Method not allowed: ${String(item?.method || "")}` },
          id: item?.id ?? null,
        },
        { status: 403 },
      );
    }
  }

  const candidates = getUpstreamRpcCandidates();
  let lastStatus = 502;
  let lastBody = JSON.stringify({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Solana RPC unavailable" },
    id: Array.isArray(payload) ? null : payload?.id ?? null,
  });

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
        return new NextResponse(text, {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      lastStatus = upstream.status;
      lastBody = text || lastBody;
      // Retry fallback RPC on 403 / 429 / 5xx
      if (upstream.status !== 403 && upstream.status !== 429 && upstream.status < 500) {
        break;
      }
    } catch (err) {
      lastBody = JSON.stringify({
        jsonrpc: "2.0",
        error: { code: -32000, message: err?.message || "Upstream Solana RPC timeout" },
        id: Array.isArray(payload) ? null : payload?.id ?? null,
      });
    }
  }

  return new NextResponse(lastBody, {
    status: lastStatus >= 400 && lastStatus < 600 ? lastStatus : 502,
    headers: { "content-type": "application/json" },
  });
}
