import { NextResponse } from "next/server";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";

const ALLOWED_EXT = /\.(mp4|webm|mov|mkv)$/i;

function maxBytes() {
  const mb = Number(process.env.RMV_MAX_UPLOAD_MB || 500);
  if (!Number.isFinite(mb) || mb < 1) return 500 * 1024 * 1024;
  return Math.min(2048, mb) * 1024 * 1024;
}

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_upload_sign:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => ({}));
  const rawName = (body.filename || "video.mp4").replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!ALLOWED_EXT.test(rawName)) {
    return NextResponse.json(
      { error: "Invalid file type. Allowed: .mp4, .webm, .mov, .mkv" },
      { status: 400 },
    );
  }
  const filename = rawName;
  const storageKey = `rmv/${session.userId}/${Date.now()}_${filename}`;

  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    const clientToken = await generateClientTokenFromReadWriteToken({
      token,
      pathname: storageKey,
      validUntil: Date.now() + 15 * 60 * 1000,
    });
    return NextResponse.json({
      provider: "vercel-blob",
      storageKey,
      clientToken,
      expiresInSeconds: 900,
      maxBytes: maxBytes(),
    });
  }

  return NextResponse.json({
    provider: "mock",
    uploadUrl: `https://example-upload.invalid/${storageKey}`,
    storageKey,
    expiresInSeconds: 900,
    maxBytes: maxBytes(),
    note: "Set BLOB_READ_WRITE_TOKEN to enable Vercel Blob signed client uploads.",
  });
}
