import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import {
  getOrCreateDmThread,
  listMessageableUsers,
  listUserDmThreads,
  sendDmMessage,
} from "@/lib/db/dmRepositories";

const startSchema = z.object({
  peerUserId: z.string().trim().min(1, "Select a recipient").max(64),
  body: z.string().max(4000).optional().default(""),
  inviteVideoId: z.string().trim().max(64).optional().default(""),
  generateOneTimeCode: z.boolean().optional().default(false),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_dm_threads_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("q") || "";
  const [threads, directory] = await Promise.all([
    listUserDmThreads(session.userId),
    listMessageableUsers({ currentUserId: session.userId, search, limit: 40 }),
  ]);

  return NextResponse.json({ threads, directory });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_dm_threads_post", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, startSchema);
  if (!parsed.ok) return parsed.response;

  const created = await getOrCreateDmThread({
    userId: session.userId,
    peerUserId: parsed.data.peerUserId,
  });
  if (!created.ok) {
    return NextResponse.json({ error: created.error }, { status: 400 });
  }

  let sentMessage = null;
  if (parsed.data.body.trim() || parsed.data.inviteVideoId) {
    const sent = await sendDmMessage({
      threadId: created.thread.id,
      fromUserId: session.userId,
      body: parsed.data.body,
      inviteVideoId: parsed.data.inviteVideoId,
      generateOneTimeCode: parsed.data.generateOneTimeCode,
    });
    if (!sent.ok) {
      return NextResponse.json({ error: sent.error }, { status: sent.status || 400 });
    }
    sentMessage = sent.message;
  }

  return NextResponse.json(
    {
      ok: true,
      threadId: created.thread.id,
      message: sentMessage,
    },
    { status: 201 },
  );
}
