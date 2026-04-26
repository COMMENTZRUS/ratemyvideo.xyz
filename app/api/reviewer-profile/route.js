import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getReviewerProfile } from "@/lib/db/repositories";
import { upsertReviewerBio } from "@/lib/db/platformRepositories";

const patchSchema = z.object({
  bio: z.string().max(4000).optional().default(""),
  specialties: z.string().max(2000).optional().default(""),
});

export async function GET(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_prof_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const profile = await getReviewerProfile(session.userId);
  return NextResponse.json({ profile });
}

export async function PATCH(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_prof_patch:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = patchSchema.parse(await req.json());
  const profile = await upsertReviewerBio({
    userId: session.userId,
    bio: body.bio,
    specialties: body.specialties,
  });
  return NextResponse.json({ profile });
}
