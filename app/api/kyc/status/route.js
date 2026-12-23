import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { getKycStatus } from "@/lib/db/settlementRepositories";

export async function GET(req) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_kyc_status", session?.userId || ""),
    120,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const kyc = await getKycStatus(session.userId);
  return NextResponse.json({ kyc });
}
