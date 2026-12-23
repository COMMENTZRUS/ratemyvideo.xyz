import { NextResponse } from "next/server";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";

export async function GET(req) {
  const allowed = await checkRateLimitAsync(rateLimitKey(req, "rmv_v1_status"), 120, 60_000);
  if (!allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  return NextResponse.json({
    ok: true,
    name: "ratemyvideo-api",
    version: 1,
    modules: [
      "comment_protocol_signed_reviews",
      "panorama_creator_video_playback",
      "structured_feedback",
      "ab_campaigns",
      "thumbnail_title_tests",
      "bounties",
      "usdc_tips",
      "private_video_access_codes",
      "kyc_status_and_start",
      "payout_accounts",
      "wallet_ledger",
      "privy_solana_escrow_fund_and_settle",
      "comment_protocol_onchain_proof_sync",
      "public_review_request_pages",
      "protocol_thread_replies",
      "creator_reviewer_dm",
      "agent_webhooks",
      "video_iterations",
      "readiness_performance_heuristics",
      "genre_insights_static",
      "premiere_csv_export",
      "discover_feed",
      "content_reports",
    ],
    not_wired: [
      "solana_custom_program_verification",
      "metaplex_feedback_nft_mint",
      "kyc_webhook_callbacks",
      "websocket_realtime",
      "ml_spam_classifier",
      "full_verified_expert_manual_review",
    ],
  });
}
