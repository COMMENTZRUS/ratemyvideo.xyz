import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { getReviewRequestById } from "@/lib/db/repositories";
import { placeAuctionBid, listAuctionBids } from "@/lib/db/platformRepositories";

const postSchema = z.object({
  bidCents: z.coerce.number().int().min(0).max(1_000_000_000),
  note: z.string().max(500).optional().default(""),
});

export async function GET(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_auc_get:${ip}`, 120, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const bids = await listAuctionBids(id);
  return NextResponse.json({ bids });
}

export async function POST(req, context) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (!checkRateLimit(`rmv_auc_post:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await context.params;
  const body = postSchema.parse(await req.json());
  const result = await placeAuctionBid({
    reviewRequestId: id,
    bidderUserId: session.userId,
    bidCents: body.bidCents,
    note: body.note,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({
    ...result,
    disclaimer: "Bid stored only — no payment rails or reputation-weighted matching yet.",
  });
}
