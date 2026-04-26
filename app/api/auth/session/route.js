import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession } from "@/lib/auth/session";
import { ensureUser } from "@/lib/db/repositories";
import { verifyPrivyAccessToken } from "@/lib/auth/privy";
import { checkRateLimit } from "@/lib/security/rateLimit";

const schema = z.object({
  privyUserId: z.string().min(3),
  email: z.string().optional().default(""),
  wallet: z.string().optional().default(""),
  accessToken: z.string().optional(),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_auth_session:${ip}`, 40, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const payload = schema.parse(await req.json());
  const strict = process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true";
  const claims = await verifyPrivyAccessToken(payload.accessToken);
  if (strict && !claims) {
    return NextResponse.json(
      { error: "Privy verification required. Provide valid accessToken and PRIVY_APP_SECRET." },
      { status: 401 },
    );
  }
  if (claims?.sub && claims.sub !== payload.privyUserId) {
    return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
  }
  const { user } = await ensureUser(payload);
  await createSession({
    privyUserId: payload.privyUserId,
    userId: user.id,
  });
  return NextResponse.json({ ok: true, userId: user.id });
}

export async function DELETE() {
  const { clearSession } = await import("@/lib/auth/session");
  await clearSession();
  return NextResponse.json({ ok: true });
}
