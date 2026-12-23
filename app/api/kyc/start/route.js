import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { startKyc } from "@/lib/db/settlementRepositories";

export async function POST(req) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_kyc_start", session?.userId || ""),
    20,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const started = await startKyc({ userId: session.userId });
  return NextResponse.json({
    ...started,
    disclaimer:
      "KYC session is scaffolded. Replace KYC_PROVIDER_URL / webhook callback flow to mark approvals from your real provider.",
  });
}
