import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  getEscrowTreasuryAddress,
  redactRpcApiKey,
  solanaConfigured,
} from "@/lib/solana/config.js";
import {
  reconcileHeliusWebhookPayload,
  verifyHeliusWebhookAuth,
} from "@/lib/solana/heliusWebhook.js";

export const maxDuration = 60;

const MAX_WEBHOOK_BODY_BYTES = 512 * 1024; // 512 KB

/**
 * POST /api/webhooks/helius
 * Async Helius Enhanced Transactions webhook for confirming incoming SPL USDC or native SOL
 * transfers to SOLANA_ESCROW_TREASURY and reconciling pending bounties idempotently.
 */
export async function POST(req) {
  if (!verifyHeliusWebhookAuth(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_helius_wh"), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  if (!solanaConfigured() || !getEscrowTreasuryAddress()) {
    return NextResponse.json(
      { error: "Solana escrow treasury is not configured on this server" },
      { status: 503 },
    );
  }

  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ error: "Webhook payload too large" }, { status: 413 });
  }

  let rawText = "";
  try {
    rawText = await req.text();
  } catch {
    return NextResponse.json({ error: "Failed to read webhook body" }, { status: 400 });
  }

  if (Buffer.byteLength(rawText, "utf8") > MAX_WEBHOOK_BODY_BYTES) {
    return NextResponse.json({ error: "Webhook payload too large" }, { status: 413 });
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: "Invalid JSON webhook payload" }, { status: 400 });
  }

  try {
    const summary = await reconcileHeliusWebhookPayload(payload);
    const anyTransient =
      Boolean(summary?.hasTransientError) ||
      (Array.isArray(summary?.results) && summary.results.some((r) => Boolean(r?.transientError)));
    return NextResponse.json(summary, { status: anyTransient ? 503 : 200 });
  } catch (err) {
    const safeError = redactRpcApiKey(err?.message || "Webhook reconciliation error");
    console.error("[webhooks/helius] reconciliation error:", safeError);
    return NextResponse.json({ error: "Internal reconciliation error" }, { status: 503 });
  }
}
