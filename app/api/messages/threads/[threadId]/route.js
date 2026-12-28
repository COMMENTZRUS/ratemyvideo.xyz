import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { listDmMessages, sendDmMessage } from "@/lib/db/dmRepositories";

const sendSchema = z.object({
  body: z.string().max(4000).optional().default(""),
  inviteVideoId: z.string().trim().max(64).optional().default(""),
  generateOneTimeCode: z.boolean().optional().default(false),
});

export async function GET(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_dm_msgs_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { threadId } = await context.params;
  const result = await listDmMessages({ threadId, userId: session.userId });
  if (!result) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }
  return NextResponse.json(result);
}

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_dm_msgs_post", session.userId), 60, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, sendSchema);
  if (!parsed.ok) return parsed.response;

  const { threadId } = await context.params;
  const sent = await sendDmMessage({
    threadId,
    fromUserId: session.userId,
    body: parsed.data.body,
    inviteVideoId: parsed.data.inviteVideoId,
    generateOneTimeCode: parsed.data.generateOneTimeCode,
  });
  if (!sent.ok) {
    return NextResponse.json({ error: sent.error }, { status: sent.status || 400 });
  }
  return NextResponse.json(sent, { status: 201 });
}
