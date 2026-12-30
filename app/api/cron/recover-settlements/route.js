import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { recoverStaleSettlingBounties } from "@/lib/db/settlementRepositories";

export const maxDuration = 60;

function sha256Buffer(value) {
  return createHash("sha256").update(String(value), "utf8").digest();
}

function verifyCronAuth(req) {
  const secret = String(process.env.CRON_SECRET || "").trim();
  if (!secret) {
    return { ok: false, status: 503, error: "CRON_SECRET is not configured" };
  }
  const presented = String(req.headers.get("authorization") || "").trim();
  if (!presented) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  const expected = `Bearer ${secret}`;
  if (!timingSafeEqual(sha256Buffer(presented), sha256Buffer(expected))) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }
  return { ok: true };
}

async function handleRecover(req) {
  const auth = verifyCronAuth(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_cron_recover"), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  try {
    const { recoveredCount, bountyIds } = await recoverStaleSettlingBounties();
    return NextResponse.json({ ok: true, recoveredCount, bountyIds });
  } catch (err) {
    console.error("[cron/recover-settlements] error:", err?.message || String(err));
    return NextResponse.json({ error: "Failed to recover stale settlements" }, { status: 500 });
  }
}

export async function GET(req) {
  return handleRecover(req);
}

export async function POST(req) {
  return handleRecover(req);
}
