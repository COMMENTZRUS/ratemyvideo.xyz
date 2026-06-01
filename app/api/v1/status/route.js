import { NextResponse } from "next/server";

export async function GET() {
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
      "bounties_auctions_subscriptions_stubs",
      "stakes_nfts_prediction_stubs",
      "kyc_status_and_start",
      "payout_accounts",
      "wallet_ledger",
      "privy_solana_escrow_fund_and_settle",
      "comment_protocol_onchain_proof_sync",
      "public_review_request_pages",
      "protocol_thread_replies",
      "live_poll_chat",
      "creator_reviewer_dm",
      "group_rooms",
      "agent_webhooks",
      "video_iterations",
      "readiness_performance_heuristics",
      "genre_insights_static",
      "premiere_csv_export",
      "discover_feed",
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
