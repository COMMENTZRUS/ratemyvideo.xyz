import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createVideoIteration, listVideoIterations } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  videoId: z.string().trim().min(1),
  notes: z.string().max(8000).optional().default(""),
  readinessSnapshot: z.coerce.number().min(0).max(100).optional(),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_itn_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const iterations = await listVideoIterations(session.userId);
  return NextResponse.json({ iterations });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_itn_post", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const result = await createVideoIteration({
    ownerUserId: session.userId,
    videoId: body.videoId,
    notes: body.notes,
    readinessSnapshot: body.readinessSnapshot,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
