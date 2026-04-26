import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createVideoIteration, listVideoIterations } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  videoId: z.string().min(1),
  notes: z.string().max(8000).optional().default(""),
  readinessSnapshot: z.coerce.number().min(0).max(100).optional(),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const iterations = await listVideoIterations(session.userId);
  return NextResponse.json({ iterations });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_itn:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createVideoIteration({
    ownerUserId: session.userId,
    videoId: body.videoId,
    notes: body.notes,
    readinessSnapshot: body.readinessSnapshot,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
