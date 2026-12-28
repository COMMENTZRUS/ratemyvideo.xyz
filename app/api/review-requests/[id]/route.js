import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import {
  deleteReviewRequestForUser,
  updateReviewRequestStatus,
} from "@/lib/db/repositories";

const patchSchema = z.object({
  status: z.enum(["open", "closed", "complete"]),
});

export async function PATCH(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_patch", session.userId), 40, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const parsed = await parseJsonBody(req, patchSchema);
  if (!parsed.ok) return parsed.response;

  const updated = await updateReviewRequestStatus(id, session.userId, parsed.data.status);
  if (!updated) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }
  return NextResponse.json({ request: updated });
}

export async function DELETE(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_req_del", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const deleted = await deleteReviewRequestForUser(id, session.userId);
  if (!deleted?.ok) {
    return NextResponse.json(
      { error: deleted?.error || "Review request not found" },
      { status: deleted?.status || 404 },
    );
  }
  return NextResponse.json({ ok: true, id });
}
