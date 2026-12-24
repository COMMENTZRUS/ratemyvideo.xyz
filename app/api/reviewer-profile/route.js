import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, publicReviewerHandle, rateLimitKey, sanitizeDisplayName } from "@/lib/api/helpers";
import { getReviewerProfile, getUserById, updateUserDisplayName } from "@/lib/db/repositories";
import { upsertReviewerBio } from "@/lib/db/platformRepositories";

const patchSchema = z.object({
  displayName: z.string().max(60).optional(),
  bio: z.string().max(4000).optional(),
  specialties: z.string().max(2000).optional(),
});

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_prof_get", session.userId), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const [profile, user] = await Promise.all([
    getReviewerProfile(session.userId),
    getUserById(session.userId),
  ]);
  const displayName = user?.display_name || user?.displayName || "";
  return NextResponse.json({
    profile,
    displayName,
    handle: publicReviewerHandle(session.userId, "", displayName),
  });
}

export async function PATCH(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_prof_patch", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  let nextDisplayName;
  if (body.displayName !== undefined) {
    const trimmed = body.displayName.trim();
    const sanitized = sanitizeDisplayName(trimmed);
    if (trimmed && !sanitized) {
      return NextResponse.json(
        { error: "Display name cannot be an email address. Choose a public handle instead." },
        { status: 400 },
      );
    }
    const updatedUser = await updateUserDisplayName(session.userId, sanitized);
    nextDisplayName = updatedUser?.display_name ?? updatedUser?.displayName ?? sanitized;
  } else {
    const user = await getUserById(session.userId);
    nextDisplayName = user?.display_name || user?.displayName || "";
  }

  const profile = await upsertReviewerBio({
    userId: session.userId,
    bio: body.bio,
    specialties: body.specialties,
  });
  return NextResponse.json({
    profile,
    displayName: nextDisplayName,
    handle: publicReviewerHandle(session.userId, "", nextDisplayName),
  });
}
