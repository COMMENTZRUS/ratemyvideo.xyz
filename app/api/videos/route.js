import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createVideo, listVideosForUser } from "@/lib/db/repositories";
import { checkRateLimit } from "@/lib/security/rateLimit";

const postSchema = z.object({
  storageKey: z.string().min(1),
  blobUrl: z.string().optional().default(""),
  title: z.string().min(1).max(500),
  description: z.string().max(5000).optional().default(""),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_videos_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const rows = await listVideosForUser(session.userId);
  return NextResponse.json({ videos: rows });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_videos_post:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const json = await req.json();
  const body = postSchema.parse(json);
  const video = await createVideo({
    userId: session.userId,
    storageKey: body.storageKey,
    blobUrl: body.blobUrl,
    title: body.title,
    description: body.description,
  });
  return NextResponse.json({ video });
}
