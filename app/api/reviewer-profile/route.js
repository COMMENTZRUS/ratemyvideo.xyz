import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewerProfile } from "@/lib/db/repositories";
import { upsertReviewerBio } from "@/lib/db/platformRepositories";

const patchSchema = z.object({
  bio: z.string().max(4000).optional(),
  specialties: z.string().max(2000).optional(),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_prof_get", session.userId), 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const profile = await getReviewerProfile(session.userId);
  return NextResponse.json({ profile });
}

export async function PATCH(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_prof_patch", session.userId), 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const profile = await upsertReviewerBio({
    userId: session.userId,
    bio: body.bio,
    specialties: body.specialties,
  });
  return NextResponse.json({ profile });
}
