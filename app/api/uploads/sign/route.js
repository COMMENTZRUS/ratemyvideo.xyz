import { NextResponse } from "next/server";
import { generateClientTokenFromReadWriteToken } from "@vercel/blob/client";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";
import {
  createBunnyStreamUpload,
  getBunnyStreamConfig,
  getR2Config,
  signR2PresignedUrl,
  signUploadReceipt,
} from "@/lib/media/storage.js";

const ALLOWED_EXT = /\.(mp4|webm|mov|mkv)$/i;
const ALLOWED_CONTENT_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-matroska",
  "video/mpeg",
  "video/ogg",
];

function inferVideoContentType(filename) {
  const lower = String(filename || "").toLowerCase();
  if (lower.endsWith(".webm")) return "video/webm";
  if (lower.endsWith(".mov")) return "video/quicktime";
  if (lower.endsWith(".mkv")) return "video/x-matroska";
  return "video/mp4";
}

function maxBytes() {
  const mb = Number(process.env.RMV_MAX_UPLOAD_MB || 500);
  if (!Number.isFinite(mb) || mb < 1) return 500 * 1024 * 1024;
  return Math.min(2048, mb) * 1024 * 1024;
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_upload_sign", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const rawName = String(body.filename || "video.mp4")
    .slice(0, 180)
    .replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!ALLOWED_EXT.test(rawName)) {
    return NextResponse.json(
      { error: "Invalid file type. Allowed: .mp4, .webm, .mov, .mkv" },
      { status: 400 },
    );
  }

  const limitBytes = maxBytes();
  const sizeBytes = Number(body.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return NextResponse.json(
      { error: "A valid positive file size (sizeBytes) is required." },
      { status: 400 },
    );
  }
  if (sizeBytes > limitBytes) {
    return NextResponse.json(
      { error: `File exceeds maximum size of ${Math.round(limitBytes / (1024 * 1024))} MB.` },
      { status: 400 },
    );
  }
  const cleanSizeBytes = Math.floor(sizeBytes);

  const requestedType = String(body.contentType || "").split(";")[0].trim().toLowerCase();
  if (requestedType && !ALLOWED_CONTENT_TYPES.includes(requestedType)) {
    return NextResponse.json(
      { error: "Unsupported video content type." },
      { status: 400 },
    );
  }
  const contentType = requestedType || inferVideoContentType(rawName);

  const visibility = body.visibility === "public" ? "public" : "private";
  const storageKey = `rmv/${session.userId}/${Date.now()}_${rawName}`;

  // 1. Primary offload: Bunny Stream (free HLS adaptive transcoding + auto thumbnails + $0.01/GB egress)
  const bunny = getBunnyStreamConfig();
  if (bunny) {
    try {
      const bunnyUpload = await createBunnyStreamUpload({
        title: String(body.title || rawName).slice(0, 200),
        expiresInSeconds: 3600,
        config: bunny,
      });
      const bunnyStorageKey = `bunny:${bunnyUpload.videoGuid}/${session.userId}`;
      const uploadReceipt = signUploadReceipt({
        userId: session.userId,
        provider: "bunny-stream",
        storageKey: bunnyStorageKey,
        videoGuid: bunnyUpload.videoGuid,
        expiresInSeconds: 3600,
      });
      return NextResponse.json({
        ...bunnyUpload,
        storageKey: bunnyStorageKey,
        contentType,
        uploadReceipt,
        visibility,
        expiresInSeconds: 3600,
        maxBytes: limitBytes,
      });
    } catch (err) {
      console.error("[uploads/sign] Bunny Stream init failed:", err?.message || err);
      return NextResponse.json(
        { error: "Video streaming storage temporarily unavailable. Please retry." },
        { status: 502 },
      );
    }
  }

  // 2. Secondary offload: Cloudflare R2 ($0 egress + SigV4 presigned PUT with bound content-length & content-type)
  const r2 = getR2Config();
  if (r2) {
    const uploadUrl = signR2PresignedUrl({
      method: "PUT",
      storageKey,
      expiresInSeconds: 900,
      contentType,
      contentLength: cleanSizeBytes,
      config: r2,
    });
    const publicUrl =
      visibility === "public" && r2.publicBaseUrl
        ? `${r2.publicBaseUrl}/${storageKey}`
        : `https://${r2.endpointHost}/${r2.bucket}/${storageKey}`;
    const uploadReceipt = signUploadReceipt({
      userId: session.userId,
      provider: "r2",
      storageKey,
      expiresInSeconds: 900,
    });
    return NextResponse.json({
      provider: "r2",
      storageKey,
      uploadUrl,
      publicUrl,
      contentType,
      uploadReceipt,
      visibility,
      expiresInSeconds: 900,
      maxBytes: limitBytes,
    });
  }

  // 3. Fallback: Vercel Blob with client multipart upload
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (token) {
    const clientToken = await generateClientTokenFromReadWriteToken({
      token,
      pathname: storageKey,
      validUntil: Date.now() + 15 * 60 * 1000,
      maximumSizeInBytes: limitBytes,
      allowedContentTypes: ALLOWED_CONTENT_TYPES,
      allowOverwrite: false,
    });
    const uploadReceipt = signUploadReceipt({
      userId: session.userId,
      provider: "vercel-blob",
      storageKey,
      expiresInSeconds: 900,
    });
    return NextResponse.json({
      provider: "vercel-blob",
      multipart: true,
      storageKey,
      clientToken,
      contentType,
      uploadReceipt,
      visibility,
      expiresInSeconds: 900,
      maxBytes: limitBytes,
    });
  }

  return NextResponse.json({
    provider: "mock",
    uploadUrl: `https://example-upload.invalid/${storageKey}`,
    storageKey,
    contentType,
    visibility,
    expiresInSeconds: 900,
    maxBytes: limitBytes,
    note: "Direct video storage is not configured in this environment.",
  });
}
