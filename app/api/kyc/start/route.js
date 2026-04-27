import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { startKyc } from "@/lib/db/settlementRepositories";

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_kyc_start:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = await startKyc({ userId: session.userId });
  return NextResponse.json({
    ...started,
    disclaimer:
      "KYC session is scaffolded. Replace KYC_PROVIDER_URL / webhook callback flow to mark approvals from your real provider.",
  });
}
