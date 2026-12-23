import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getSession } from "@/lib/auth/session";
import { getPanoramaCreatorId, getPanoramaPlacementId } from "@/lib/panorama/server";

const PANORAMA_INGEST_SCHEMA_VERSION = 1;

const schema = z.object({
  placementId: z.string().trim().max(128).optional(),
  publisherId: z.string().trim().max(128).optional(),
  campaignId: z.string().trim().max(128).optional().default(""),
  creativeId: z.string().trim().min(1).max(128),
  decisionId: z.string().trim().max(128).optional(),
  adType: z.enum(["video", "static", "display"]).optional().default("video"),
  correlationId: z.string().trim().max(128).optional(),
  context: z
    .record(z.string().max(64), z.union([z.string().max(256), z.number(), z.boolean(), z.null()]))
    .optional()
    .default({}),
});

function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

function getImpressionSigningSecret() {
  const publisherSecret = String(process.env.PANORAMA_PUBLISHER_SECRET || "").trim();
  if (process.env.NODE_ENV === "production") {
    return publisherSecret;
  }
  return publisherSecret || String(process.env.PANORAMA_API_KEY || "").trim();
}

function signImpressionServerSide(canonical, secret) {
  if (secret) {
    const h = crypto.createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
    return `0x${(h + h).slice(0, 128)}`;
  }
  const h = crypto
    .createHash("sha256")
    .update(`panorama:server-sig:v1:${canonical}`, "utf8")
    .digest("hex");
  return `0x${(h + h).slice(0, 128)}`;
}

function panoramaBaseUrl() {
  return String(
    process.env.PANORAMA_API_BASE_URL || process.env.NEXT_PUBLIC_PANORAMA_MARKET_API || "",
  )
    .trim()
    .replace(/\/$/, "");
}

export async function POST(req) {
  const session = await getSession();
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_pan_imp", session?.userId || ""),
    120,
    60_000,
  );
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, schema);
  if (!parsed.ok) return parsed.response;
  const args = parsed.data;

  const base = panoramaBaseUrl();
  if (!base) {
    return NextResponse.json({ ok: false, skipped: true, reason: "Panorama API not configured" });
  }

  const signingSecret = getImpressionSigningSecret();
  if (process.env.NODE_ENV === "production" && !signingSecret) {
    return NextResponse.json(
      { ok: false, error: "Panorama impression signing secret is not configured" },
      { status: 503 },
    );
  }

  const correlationId = args.correlationId || args.decisionId || crypto.randomUUID();
  const eventId = `evt_rmv_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const surface = args.adType === "video" ? "video" : "display";

  // Pin publisherId and placementId server-side so unauthenticated callers cannot sign arbitrary IDs
  const pinnedPublisherId = getPanoramaCreatorId();
  const pinnedPlacementId = getPanoramaPlacementId();

  const payload = {
    eventId,
    placementId: pinnedPlacementId,
    campaignId: args.campaignId || "",
    creativeId: args.creativeId,
    decisionId: args.decisionId || correlationId,
    schemaVersion: PANORAMA_INGEST_SCHEMA_VERSION,
    adType: args.adType,
    correlationId,
    publisherId: pinnedPublisherId,
    surface,
    ctx: {
      source: "ratemyvideo",
      ...(args.context || {}),
    },
    ...(session?.userId ? { viewerKey: session.userId } : {}),
  };

  const canonical = stableStringify(payload);
  const signature = signImpressionServerSide(canonical, signingSecret);
  const apiKey = String(process.env.PANORAMA_API_KEY || "").trim();

  try {
    const upstream = await fetch(`${base}/ingest/impression`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-ecosystem-correlation-id": correlationId,
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(8_000),
      body: JSON.stringify({ ...payload, signature }),
    });
    return NextResponse.json(
      { ok: upstream.ok, status: upstream.status, eventId, correlationId },
      { status: upstream.ok ? 200 : 502 },
    );
  } catch {
    return NextResponse.json({ ok: false, status: 0, error: "Upstream impression ingest failed" }, { status: 502 });
  }
}
