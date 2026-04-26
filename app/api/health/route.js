import { NextResponse } from "next/server";
import { hasDatabase } from "@/lib/db/client";

export async function GET() {
  const warnings = [];
  if (!(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim()) {
    warnings.push("NEXT_PUBLIC_PRIVY_APP_ID missing.");
  }
  if (!process.env.DATABASE_URL) warnings.push("DATABASE_URL missing; in-memory only.");
  if (!process.env.BLOB_READ_WRITE_TOKEN) warnings.push("BLOB_READ_WRITE_TOKEN missing; uploads disabled.");
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === "production") {
    warnings.push("SESSION_SECRET should be set in production.");
  }

  return NextResponse.json({
    ok: true,
    stack: "nextjs",
    service: "ratemyvideo-xyz",
    hasDatabase: hasDatabase(),
    warnings,
    timestamp: new Date().toISOString(),
  });
}
