import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { isSafeHttpUrl, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createThumbnailTitleTest, listMyThumbnailTests } from "@/lib/db/platformRepositories";

const variantSchema = z.object({
  label: z.string().trim().max(32).optional(),
  thumbnailUrl: z
    .string()
    .trim()
    .min(8, "Enter a valid thumbnail image URL")
    .max(4000)
    .refine((u) => isSafeHttpUrl(u), "Thumbnail URL must start with http:// or https://"),
  headline: z.string().trim().min(1, "Headline is required").max(500),
});

const postSchema = z.object({
  title: z.string().trim().min(1, "Test title is required").max(200),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  variants: z.array(variantSchema).min(2).max(6),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_tt_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const tests = await listMyThumbnailTests(session.userId);
  return NextResponse.json({ tests });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_tt_post", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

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
  return NextResponse.json(result, { status: 201 });
}
