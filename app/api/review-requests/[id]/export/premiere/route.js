import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import { listReviewsForRequest, getReviewRequestById, getVideoById } from "@/lib/db/repositories";
import { buildPremiereCsvMarkers } from "@/lib/rmv/premiereMarkers";

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_exp", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const reviews = await listReviewsForRequest(id, session.userId);
  if (reviews === null) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const rr = await getReviewRequestById(id);
  const video = rr ? await getVideoById(rr.video_id || rr.videoId) : null;
  const csv = buildPremiereCsvMarkers({ videoTitle: video?.title || "Video", reviews });
  const safeId = String(id || "export").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="rmv-${safeId}-markers.csv"`,
    },
  });
}
