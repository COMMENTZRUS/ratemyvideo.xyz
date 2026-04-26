import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { updateRmvContentReportStatus } from "@/lib/db/repositories";

export async function POST(req) {
  const session = await getSession();
  if (!session?.privyUserId || !isRmvAdmin(session.privyUserId)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const form = await req.formData();
  const reportId = String(form.get("reportId") || "");
  const status = String(form.get("status") || "reviewed");
  if (!reportId) {
    return NextResponse.json({ error: "reportId required" }, { status: 400 });
  }
  await updateRmvContentReportStatus(reportId, status);
  return NextResponse.redirect(new URL("/admin", req.url));
}
