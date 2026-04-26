import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { createAbCampaign, listAbCampaignsForUser } from "@/lib/db/repositories";

const variantSchema = z.object({
  videoId: z.string().min(1),
  label: z.string().min(1).max(32),
});

const postSchema = z.object({
  title: z.string().max(200).optional().default("A/B test"),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  templateSlug: z.string().max(64).optional().default("general"),
  reviewMode: z.enum(["full", "hook"]).optional().default("full"),
  hookSeconds: z.coerce.number().int().min(3).max(120).optional().default(10),
  variants: z.array(variantSchema).min(2).max(8),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_ab_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const campaigns = await listAbCampaignsForUser(session.userId);
  return NextResponse.json({ campaigns });
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_ab_post:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await createAbCampaign({
    userId: session.userId,
    title: body.title,
    goals: body.goals,
    reviewerTarget: body.reviewerTarget,
    templateSlug: body.templateSlug,
    reviewMode: body.reviewMode,
    hookSeconds: body.hookSeconds,
    variants: body.variants,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result);
}
