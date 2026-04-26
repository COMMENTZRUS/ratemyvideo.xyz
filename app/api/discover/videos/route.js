import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { listPublicVideos } from "@/lib/db/platformRepositories";

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_disc_v:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const limit = Number(searchParams.get("limit") || "40");
  const videos = await listPublicVideos(limit);
  return NextResponse.json({ videos });
}
