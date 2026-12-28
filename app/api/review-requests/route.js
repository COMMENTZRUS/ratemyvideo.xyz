import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import {
  createReviewRequest,
  getVideoForUser,
  isValidTemplateSlug,
  listMyReviewRequests,
  listOpenReviewRequestsForReviewer,
} from "@/lib/db/repositories";

const postSchema = z.object({
  videoId: z.string().min(1),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  templateSlug: z.string().max(64).optional().default("general"),
  reviewMode: z.enum(["full", "hook"]).optional().default("full"),
  hookSeconds: z.coerce.number().int().min(3).max(120).optional().default(10),
  audienceJson: z
    .record(z.string().max(64), z.union([z.string().max(256), z.number(), z.boolean()]))
    .optional()
    .default({}),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { searchParams } = new URL(req.url);
  const scope = searchParams.get("scope") || "mine";
  if (scope === "open") {
    const rows = await listOpenReviewRequestsForReviewer(session.userId);
    return NextResponse.json({ requests: rows });
  }
  const rows = await listMyReviewRequests(session.userId);
  return NextResponse.json({ requests: rows });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_post", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const owned = await getVideoForUser(body.videoId, session.userId);
  if (!owned) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }
  if (!(await isValidTemplateSlug(body.templateSlug))) {
    return NextResponse.json({ error: "Unknown review template" }, { status: 400 });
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
  return NextResponse.json({ request }, { status: 201 });
}
