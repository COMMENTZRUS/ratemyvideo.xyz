import { NextResponse } from "next/server";
import { hasDatabase } from "@/lib/db/client";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";

export async function GET(req) {
  if (!checkRateLimit(rateLimitKey(req, "rmv_health"), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const warnings = [];
  if (!(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim()) {
    warnings.push("Auth client not configured.");
  }
  if (!hasDatabase()) warnings.push("Running in in-memory mode (no persistent database).");
  if (!process.env.BLOB_READ_WRITE_TOKEN) warnings.push("Video blob storage not configured.");
  if (
    process.env.NODE_ENV === "production" &&
    String(process.env.SESSION_SECRET || "").trim().length < 32
  ) {
    warnings.push("Session signing key is missing or too short for production.");
  }

  return NextResponse.json({
    ok: true,
    stack: "nextjs",
    service: "ratemyvideo-xyz",
    hasDatabase: hasDatabase(),
    warningsCount: warnings.length,
    warnings,
    timestamp: new Date().toISOString(),
  });
}
