import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { registerAgentWebhook, listAgentWebhooks } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  url: z.string().url().max(2000),
  events: z.string().max(500).optional().default("review.completed"),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const webhooks = await listAgentWebhooks(session.userId);
  return NextResponse.json({ webhooks });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_agt:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await registerAgentWebhook({
    userId: session.userId,
    url: body.url,
    events: body.events,
  });
  return NextResponse.json(result);
}
