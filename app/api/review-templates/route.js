import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { listReviewTemplates } from "@/lib/db/repositories";

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_tpl_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const templates = await listReviewTemplates();
  return NextResponse.json({ templates });
}
