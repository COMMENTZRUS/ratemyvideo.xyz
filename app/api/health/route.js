import { NextResponse } from "next/server";
import { hasDatabase } from "@/lib/db/client";

export async function GET() {
  const warnings = [];
  if (!(process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim()) {
    warnings.push("NEXT_PUBLIC_PRIVY_APP_ID missing.");
  }
  if (!process.env.DATABASE_URL) warnings.push("DATABASE_URL missing; in-memory only.");
  if (!process.env.BLOB_READ_WRITE_TOKEN) warnings.push("BLOB_READ_WRITE_TOKEN missing; uploads disabled.");
  if (!(process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL || "").trim() && process.env.NODE_ENV === "production") {
    warnings.push("NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL missing; comment protocol uses production default.");
  }
  if (!(process.env.NEXT_PUBLIC_PANORAMA_MARKET_API || "").trim()) {
    warnings.push("NEXT_PUBLIC_PANORAMA_MARKET_API missing; Panorama playback/ads disabled.");
  }
  if (!(process.env.PANORAMA_API_KEY || "").trim()) {
    warnings.push("PANORAMA_API_KEY missing; server-side Panorama video registration disabled.");
  }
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
