import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getReviewRequestById } from "@/lib/db/repositories";
import { findLiveSessionForRequest, listLiveMessages } from "@/lib/db/platformRepositories";

export async function GET(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_lvs_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const rr = await getReviewRequestById(id);
  if (!rr) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const owner = rr.user_id || rr.userId;
  const isOpen = rr.status === "open";
  if (owner !== session.userId && !isOpen) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const sess = await findLiveSessionForRequest(id);
  if (!sess) {
    return NextResponse.json({ session: null, messages: [] });
  }
  const sid = sess.id;
  const messages = await listLiveMessages(sid, 200);
  return NextResponse.json({ session: sess, messages });
}
