import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { joinGroupRoom } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  slug: z.string().min(3).max(48),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_grpj:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = postSchema.parse(await req.json());
  const result = await joinGroupRoom({ slug: body.slug, userId: session.userId });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 404 });
  }
  return NextResponse.json(result);
}
