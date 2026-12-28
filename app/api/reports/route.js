import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createRmvContentReport } from "@/lib/db/repositories";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";

const schema = z.object({
  targetType: z.enum(["video", "review_request", "user"]),
  targetId: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(3, "Please provide a brief reason").max(500),
  notes: z.string().max(2000).optional().default(""),
});

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Sign in to report content" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_report", session.userId), 20, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const parsed = await parseJsonBody(req, schema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const report = await createRmvContentReport({
    reporterPrivyUserId: session.privyUserId || "",
    targetType: body.targetType,
    targetId: body.targetId,
    reason: body.reason,
    notes: body.notes,
  });
  return NextResponse.json({ ok: true, id: report.id }, { status: 201 });
}
