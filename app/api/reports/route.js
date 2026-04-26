import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { createRmvContentReport } from "@/lib/db/repositories";
import { checkRateLimit } from "@/lib/security/rateLimit";

const schema = z.object({
  targetType: z.enum(["video", "review_request", "user"]),
  targetId: z.string().min(1).max(200),
  reason: z.string().min(3).max(500),
  notes: z.string().max(2000).optional().default(""),
});

export async function POST(req) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_report:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const body = schema.parse(await req.json());
  const session = await getSession();
  const report = await createRmvContentReport({
    reporterPrivyUserId: session?.privyUserId || "",
    targetType: body.targetType,
    targetId: body.targetId,
    reason: body.reason,
    notes: body.notes,
  });
  return NextResponse.json({ ok: true, id: report.id });
}
