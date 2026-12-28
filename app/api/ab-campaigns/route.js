import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { createAbCampaign, isValidTemplateSlug, listAbCampaignsForUser } from "@/lib/db/repositories";

const variantSchema = z.object({
  videoId: z.string().min(1),
  label: z.string().trim().min(1).max(32),
});

const postSchema = z.object({
  title: z.string().trim().min(1).max(200).optional().default("A/B test"),
  goals: z.string().max(8000).optional().default(""),
  reviewerTarget: z.coerce.number().int().min(1).max(500).optional().default(10),
  templateSlug: z.string().max(64).optional().default("general"),
  reviewMode: z.enum(["full", "hook"]).optional().default("full"),
  hookSeconds: z.coerce.number().int().min(3).max(120).optional().default(10),
  variants: z.array(variantSchema).min(2).max(8),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_ab_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const campaigns = await listAbCampaignsForUser(session.userId);
  return NextResponse.json({ campaigns });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_ab_post", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (!(await isValidTemplateSlug(body.templateSlug))) {
    return NextResponse.json({ error: "Unknown review template" }, { status: 400 });
  }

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
  return NextResponse.json(result, { status: 201 });
}
