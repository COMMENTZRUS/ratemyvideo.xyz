import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { updateRmvContentReportStatus } from "@/lib/db/repositories";

const ALLOWED_STATUSES = new Set(["open", "reviewed", "dismissed"]);

export async function POST(req) {
  const session = await getSession();
  if (!session?.privyUserId || !isRmvAdmin(session.privyUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_admin_report", session.userId), 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  // Same-origin CSRF check for form POSTs
  const origin = req.headers.get("origin");
  const expectedOrigin = new URL(req.url).origin;
  if (origin && origin !== expectedOrigin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const form = await req.formData();
  const reportId = String(form.get("reportId") || "").trim();
  const status = String(form.get("status") || "reviewed").trim().toLowerCase();
  if (!reportId) {
    return NextResponse.json({ error: "reportId required" }, { status: 400 });
  }
  if (!ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: "Invalid report status" }, { status: 400 });
  }

  await updateRmvContentReportStatus(reportId, status);
  // 303 See Other ensures browser issues a GET to /admin instead of re-POSTing
  return NextResponse.redirect(new URL("/admin", req.url), { status: 303 });
}
