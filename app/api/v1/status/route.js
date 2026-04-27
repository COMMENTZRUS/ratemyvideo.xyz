import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    name: "ratemyvideo-api",
    version: 1,
    modules: [
      "structured_feedback",
      "ab_campaigns",
      "thumbnail_title_tests",
      "bounties_auctions_subscriptions_stubs",
      "stakes_nfts_prediction_stubs",
      "kyc_status_and_start",
      "payout_accounts",
      "wallet_ledger",
      "bounty_fund_and_settle",
      "proof_of_feedback_hash",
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
      "solana_on_chain_program_verification",
      "privy_solana_transfer_execution",
      "stripe_connect_transfer_execution",
      "kyc_webhook_callbacks",
      "websocket_realtime",
      "ml_spam_classifier",
      "full_verified_expert_manual_review",
    ],
  });
}
