import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, clearSession } from "@/lib/auth/session";
import { ensureUser } from "@/lib/db/repositories";
import {
  fetchVerifiedPrivyUser,
  getClaimSubject,
  isPrivyServerVerificationConfigured,
  verifyPrivyAccessToken,
} from "@/lib/auth/privy";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getCommentProtocolServerOrigin } from "@/lib/commentProtocol/constants";

async function fetchProtocolUsernameBestEffort(accessToken) {
  const token = String(accessToken || "").trim();
  if (!token) return "";
  try {
    const origin = getCommentProtocolServerOrigin();
    const res = await fetch(`${origin}/api/v1/users/me/comments`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(2_500),
    });
    if (!res.ok) return "";
    const j = await res.json().catch(() => null);
    return typeof j?.username === "string" ? j.username.trim() : "";
  } catch {
    return "";
  }
}

const schema = z.object({
  privyUserId: z.string().min(3).max(200).optional(),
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

  const isProd = process.env.NODE_ENV === "production";
  const explicitStrict = process.env.REQUIRE_PRIVY_SERVER_VERIFICATION === "true";
  const serverConfigured = isPrivyServerVerificationConfigured();
  const requireVerification = isProd || explicitStrict || serverConfigured;

  let resolvedPrivyUserId = "";
  let resolvedEmail = "";
  let resolvedWallet = "";

  if (requireVerification) {
    if (!serverConfigured) {
      return NextResponse.json(
        { error: "Server authentication is not configured." },
        { status: 503 },
      );
    }
    const claims = await verifyPrivyAccessToken(payload.accessToken);
    const subject = getClaimSubject(claims);
    if (!claims || !subject) {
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
      verifiedProfile = await fetchVerifiedPrivyUser(subject);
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

  const protocolUsername = await fetchProtocolUsernameBestEffort(payload.accessToken);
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
