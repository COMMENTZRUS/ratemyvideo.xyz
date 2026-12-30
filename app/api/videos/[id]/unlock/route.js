import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { assertSameOriginMutation, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getVideoById } from "@/lib/db/repositories";
import { redeemVideoAccessCode } from "@/lib/db/privateAccessRepositories";
import {
  privateUnlockCookieName,
  signPrivateVideoUnlockToken,
} from "@/lib/rmv/accessCodes.js";

const unlockSchema = z.object({
  code: z.string().trim().min(6, "Enter your one-time access code").max(40),
});

export async function POST(req, context) {
  const originCheck = assertSameOriginMutation(req);
  if (!originCheck.ok) return originCheck.response;

  const session = await getSession();
  const { id } = await context.params;
  const safeVideoId = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);

  const [callerAllowed, perVideoCallerAllowed, perVideoGlobalAllowed] = await Promise.all([
    checkRateLimitAsync(rateLimitKey(req, "rmv_vid_unlock", session?.userId || ""), 20, 60_000),
    checkRateLimitAsync(
      rateLimitKey(req, `rmv_vid_unlock_v:${safeVideoId}`, session?.userId || ""),
      10,
      60_000,
    ),
    checkRateLimitAsync(`rmv_vid_unlock_global:${safeVideoId}`, 60, 60_000),
  ]);
  if (!callerAllowed || !perVideoCallerAllowed || !perVideoGlobalAllowed) {
    return NextResponse.json(
      { error: "Too many unlock attempts. Please wait a minute and try again." },
      { status: 429 },
    );
  }

  const video = await getVideoById(id);
  if (!video) {
    return NextResponse.json({ error: "Video not found" }, { status: 404 });
  }

  const parsed = await parseJsonBody(req, unlockSchema);
  if (!parsed.ok) return parsed.response;

  const result = await redeemVideoAccessCode({
    videoId: video.id,
    code: parsed.data.code,
    userId: session?.userId || "",
  });
  if (!result.ok) {
    const status = result.status === 401 || result.status === 403 ? result.status : 403;
    return NextResponse.json({ error: result.error }, { status });
  }

  const jar = await cookies();
  jar.set(privateUnlockCookieName(video.id), signPrivateVideoUnlockToken(video.id, result.codeId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });

  return NextResponse.json({
    ok: true,
    videoId: video.id,
    unlocked: true,
  });
}
