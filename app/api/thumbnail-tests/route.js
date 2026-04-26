import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createThumbnailTitleTest, listMyThumbnailTests } from "@/lib/db/platformRepositories";

const variantSchema = z.object({
  label: z.string().max(32).optional(),
  thumbnailUrl: z.string().min(8).max(4000),
  headline: z.string().min(1).max(500),
});

const postSchema = z.object({
  title: z.string().max(200).optional(),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  variants: z.array(variantSchema).min(2).max(6),
});

export async function GET() {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const tests = await listMyThumbnailTests(session.userId);
  return NextResponse.json({ tests });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_tt_post:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createThumbnailTitleTest({
    userId: session.userId,
    title: body.title,
    goals: body.goals,
    reviewerTarget: body.reviewerTarget,
    variants: body.variants,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
