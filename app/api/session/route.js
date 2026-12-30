import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { publicReviewerHandle, rateLimitKey } from "@/lib/api/helpers";
import { getUserById } from "@/lib/db/repositories";

export async function GET(req) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_session_get", session?.userId || ""),
    120,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ ok: false, error: "Rate limit exceeded" }, { status: 429 });
  }
  if (!session?.userId) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const user = await getUserById(session.userId);
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const displayName = user.display_name || user.displayName || "";
  const authSource = session.authSource || "creator";
  return NextResponse.json({
    ok: true,
    authSource,
    user: {
      id: user.id,
      email: user.email || "",
      displayName,
      handle: publicReviewerHandle(user.id, "", displayName),
      privyUserId: user.privy_user_id || user.privyUserId,
      authSource,
    },
  });
}
