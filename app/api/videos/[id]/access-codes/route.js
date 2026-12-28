import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import {
  createVideoAccessCodes,
  listVideoAccessCodes,
  revokeVideoAccessCode,
} from "@/lib/db/privateAccessRepositories";

const postSchema = z.object({
  count: z.number().int().min(1).max(25).optional().default(1),
  label: z.string().trim().max(120).optional().default(""),
  recipientUserId: z.string().trim().max(64).optional().default(""),
  expiresInHours: z.number().min(1).max(24 * 365).optional().default(168),
});

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_codes_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const result = await listVideoAccessCodes({
    videoId: id,
    creatorUserId: session.userId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 404 });
  }
  return NextResponse.json({ codes: result.codes });
}

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_codes_post", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;

  const { id } = await context.params;
  const result = await createVideoAccessCodes({
    videoId: id,
    creatorUserId: session.userId,
    count: parsed.data.count,
    label: parsed.data.label,
    recipientUserId: parsed.data.recipientUserId,
    expiresInHours: parsed.data.expiresInHours,
  });
  if (!result.ok) {
    const status = result.error === "Video not found" ? 404 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ codes: result.codes }, { status: 201 });
}

export async function DELETE(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_vid_codes_del", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const { searchParams } = new URL(req.url);
  const codeId = searchParams.get("codeId") || "";
  const result = await revokeVideoAccessCode({
    videoId: id,
    creatorUserId: session.userId,
    codeId,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
