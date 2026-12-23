import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { assertSameOriginMutation, rateLimitKey } from "@/lib/api/helpers";
import { updateRmvContentReportStatus } from "@/lib/db/repositories";

const ALLOWED_STATUSES = new Set(["open", "reviewed", "dismissed"]);

export async function POST(req) {
  const session = await getSession();
  if (!session?.privyUserId || !isRmvAdmin(session.privyUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_admin_report", session.userId),
    60,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  // Strict same-origin CSRF check for form POSTs (never allow missing Origin on cross-site POST)
  const originCheck = assertSameOriginMutation(req);
  if (!originCheck.ok) {
    return originCheck.response;
  }

  let form;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form payload" }, { status: 400 });
  }

  const reportId = String(form.get("reportId") || "").trim();
  const status = String(form.get("status") || "reviewed").trim().toLowerCase();
  if (!reportId) {
    return NextResponse.json({ error: "reportId required" }, { status: 400 });
  }
  if (!ALLOWED_STATUSES.has(status)) {
    return NextResponse.json({ error: "Invalid report status" }, { status: 400 });
  }

  const updated = await updateRmvContentReportStatus(reportId, status);
  if (!updated) {
    return NextResponse.json({ error: "Report not found" }, { status: 404 });
  }
  // 303 See Other ensures browser issues a GET to /admin instead of re-POSTing
  return NextResponse.redirect(new URL("/admin", req.url), { status: 303 });
}
