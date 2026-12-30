import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, clearSession } from "@/lib/auth/session";
import { ensureUser } from "@/lib/db/repositories";
import {
  fetchVerifiedPrivyUser,
  getClaimSubject,
  isCommenterPrivyConfigured,
  isCommenterPrivyServerVerificationConfigured,
  isPrivyServerVerificationConfigured,
  verifyPrivyAccessTokenWithSource,
} from "@/lib/auth/privy";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { resolveSingleCommentProtocolHandle } from "@/lib/commentProtocol/handleSync";

const schema = z.object({
  privyUserId: z.string().min(3).max(200).optional(),
  privyRole: z.enum(["creator", "commenter"]).optional().default("creator"),
  email: z.string().max(320).optional().default(""),
  wallet: z.string().max(128).optional().default(""),
  accessToken: z.string().max(8192).optional(),
});

export async function POST(req) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_auth_session"), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, schema);
  if (!parsed.ok) return parsed.response;
  const payload = parsed.data;
  const preferredRole = payload.privyRole || "creator";

  const isProd = process.env.NODE_ENV === "production";
  const explicitStrict = process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true";
  const serverConfigured = isPrivyServerVerificationConfigured();
  const requireVerification = isProd || explicitStrict || serverConfigured;

  let resolvedPrivyUserId = "";
  let resolvedEmail = "";
  let resolvedWallet = "";

  if (requireVerification) {
    if (
      preferredRole === "commenter" &&
      isCommenterPrivyConfigured() &&
      !isCommenterPrivyServerVerificationConfigured()
    ) {
      return NextResponse.json(
        {
          error:
            "Commenter sign-in server secret (COMMENT_PROTOCOL_PRIVY_APP_SECRET) is not configured.",
        },
        { status: 503 },
      );
    }
    if (!serverConfigured) {
      return NextResponse.json(
        { error: "Server authentication is not configured." },
        { status: 503 },
      );
    }
    const verified = await verifyPrivyAccessTokenWithSource(payload.accessToken, preferredRole);
    const subject = getClaimSubject(verified?.claims);
    if (!verified?.claims || !subject) {
      return NextResponse.json(
        { error: "Invalid or expired Privy access token." },
        { status: 401 },
      );
    }
    if (payload.privyUserId && payload.privyUserId !== subject) {
      return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
    }
    resolvedPrivyUserId = subject;

    // Strictly rely on Privy's authoritative user record — NEVER fall back to client-supplied email/wallet
    let verifiedProfile = null;
    try {
      verifiedProfile = await fetchVerifiedPrivyUser(subject, verified.source);
    } catch {
      verifiedProfile = null;
    }
    if (verifiedProfile) {
      resolvedEmail = verifiedProfile.email || "";
      resolvedWallet = verifiedProfile.wallet || "";
    } else {
      resolvedEmail = "";
      resolvedWallet = "";
    }
  } else {
    // Local dev without PRIVY_APP_SECRET only
    if (!payload.privyUserId) {
      return NextResponse.json({ error: "privyUserId is required in local dev mode." }, { status: 400 });
    }
    resolvedPrivyUserId = payload.privyUserId;
    resolvedEmail = payload.email;
    resolvedWallet = payload.wallet;
  }

  const protocolUsername = await resolveSingleCommentProtocolHandle({
    email: resolvedEmail,
    wallet: resolvedWallet,
  });
  const { user } = await ensureUser({
    privyUserId: resolvedPrivyUserId,
    email: resolvedEmail,
    wallet: resolvedWallet,
    displayName: protocolUsername,
  });

  await createSession({
    privyUserId: resolvedPrivyUserId,
    userId: user.id,
  });

  return NextResponse.json({ ok: true, userId: user.id });
}

export async function DELETE() {
  await clearSession();
  return NextResponse.json({ ok: true });
}
