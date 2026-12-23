import { NextResponse } from "next/server";
import { hasDatabase, sql } from "@/lib/db/client";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";

const DB_HEALTH_TIMEOUT_MS = 3_000;

async function checkDatabaseHealth() {
  if (!hasDatabase()) {
    return { ok: true, status: "memory" };
  }
  let timer;
  try {
    await Promise.race([
      sql("select 1 as ok"),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("db_health_timeout")), DB_HEALTH_TIMEOUT_MS);
        timer.unref?.();
      }),
    ]);
    return { ok: true, status: "connected" };
  } catch {
    return { ok: false, status: "error" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_health"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const dbCheck = await checkDatabaseHealth();
  const status = dbCheck.ok ? 200 : 503;

  let isAdmin = false;
  try {
    const session = await getSession();
    isAdmin = Boolean(session?.privyUserId && isRmvAdmin(session.privyUserId));
  } catch {
    isAdmin = false;
  }

  const basePayload = {
    ok: dbCheck.ok,
    database: dbCheck.status,
    stack: "nextjs",
    service: "ratemyvideo-xyz",
    timestamp: new Date().toISOString(),
  };

  if (!isAdmin) {
    return NextResponse.json(basePayload, { status });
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

  return NextResponse.json(
    {
      ...basePayload,
      hasDatabase: hasDatabase(),
      warningsCount: warnings.length,
      warnings,
    },
    { status },
  );
}
