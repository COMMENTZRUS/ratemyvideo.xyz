import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, clearSession } from "@/lib/auth/session";
import { ensureUser, markUsersHandleSyncChecked } from "@/lib/db/repositories";
import {
  fetchVerifiedPrivyUser,
  getClaimSubject,
  isCommenterPrivyConfigured,
  isCommenterPrivyServerVerificationConfigured,
  isCreatorPrivyConfigured,
  isCreatorPrivyServerVerificationConfigured,
  isPrivyServerVerificationConfigured,
  verifyPrivyAccessTokenWithSource,
} from "@/lib/auth/privy";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { assertSameOriginMutation, parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { resolveSingleCommentProtocolHandle } from "@/lib/commentProtocol/handleSync";

const schema = z.object({
  privyUserId: z.string().min(3).max(200).optional(),
  privyRole: z.enum(["creator", "commenter"]).optional().default("creator"),
  email: z.string().max(320).optional().default(""),
  wallet: z.string().max(128).optional().default(""),
  accessToken: z.string().max(8192).optional(),
});

export async function POST(req) {
  const originCheck = assertSameOriginMutation(req);
  if (!originCheck.ok) return originCheck.response;

  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_auth_session"), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, schema);
  if (!parsed.ok) return parsed.response;
  const payload = parsed.data;
  const preferredRole = payload.privyRole || "creator";

  const isProd = process.env.NODE_ENV === "production";
  const explicitStrict = process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true";
  const allowInsecureDevAuth = !isProd && process.env.ALLOW_INSECURE_DEV_AUTH === "true";
  const serverConfigured = isPrivyServerVerificationConfigured();
  const requireVerification = isProd || explicitStrict || serverConfigured || !allowInsecureDevAuth;

  let resolvedPrivyUserId = "";
  let resolvedEmail = "";
  let resolvedWallet = "";
  let resolvedAuthSource = preferredRole;
  let resolvedPrivyAppId = "";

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
    if (
      preferredRole === "creator" &&
      isCreatorPrivyConfigured() &&
      !isCreatorPrivyServerVerificationConfigured()
    ) {
      return NextResponse.json(
        {
          error: "Creator sign-in server secret (PRIVY_APP_SECRET) is not configured.",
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
    const expectedSource =
      preferredRole === "commenter" && isCommenterPrivyConfigured() ? "commenter" : "creator";
    if (isCommenterPrivyConfigured() && verified.source !== expectedSource) {
      return NextResponse.json({ error: "Privy app role mismatch." }, { status: 401 });
    }
    if (payload.privyUserId && payload.privyUserId !== subject) {
      return NextResponse.json({ error: "Token subject mismatch." }, { status: 401 });
    }
    resolvedPrivyUserId = subject;
    resolvedAuthSource = verified.source;
    resolvedPrivyAppId = verified.appId || "";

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
    // Explicit local dev opt-in (ALLOW_INSECURE_DEV_AUTH=true) without PRIVY_APP_SECRET only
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
  if (!protocolUsername) {
    await markUsersHandleSyncChecked([user.id]);
  }

  await createSession({
    privyUserId: resolvedPrivyUserId,
    userId: user.id,
    authSource: resolvedAuthSource,
    privyAppId: resolvedPrivyAppId,
  });

  return NextResponse.json({ ok: true, userId: user.id, authSource: resolvedAuthSource });
}

export async function DELETE(req) {
  const originCheck = assertSameOriginMutation(req);
  if (!originCheck.ok) return originCheck.response;

  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_auth_session_del"), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  await clearSession();
  return NextResponse.json({ ok: true });
}
