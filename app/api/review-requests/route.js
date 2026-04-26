import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import {
  createReviewRequest,
  getVideoForUser,
  listMyReviewRequests,
  listOpenReviewRequestsForReviewer,
  countReviewsForRequest,
} from "@/lib/db/repositories";

const postSchema = z.object({
  videoId: z.string().min(1),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  templateSlug: z.string().max(64).optional().default("general"),
  reviewMode: z.enum(["full", "hook"]).optional().default("full"),
  hookSeconds: z.coerce.number().int().min(3).max(120).optional().default(10),
  audienceJson: z.record(z.string(), z.any()).optional().default({}),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_req_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") || "mine";
  if (scope === "open") {
    const rows = await listOpenReviewRequestsForReviewer(session.userId);
    const withCounts = await Promise.all(
      rows.map(async (r) => ({
        ...r,
        review_count: await countReviewsForRequest(r.id),
      })),
    );
    return NextResponse.json({ requests: withCounts });
  }
  const rows = await listMyReviewRequests(session.userId);
  const withCounts = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      review_count: await countReviewsForRequest(r.id),
    })),
  );
  return NextResponse.json({ requests: withCounts });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_req_post:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const owned = await getVideoForUser(body.videoId, session.userId);
  if (!owned) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }
  const request = await createReviewRequest({
    userId: session.userId,
    videoId: body.videoId,
    goals: body.goals,
    reviewerTarget: body.reviewerTarget,
    templateSlug: body.templateSlug,
    reviewMode: body.reviewMode,
    hookSeconds: body.hookSeconds,
    audienceJson: body.audienceJson,
  });
  return NextResponse.json({ request });
}
