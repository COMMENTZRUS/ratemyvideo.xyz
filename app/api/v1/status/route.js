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
      "on_chain_escrow",
      "privy_token_payouts",
      "websocket_realtime",
      "ml_spam_classifier",
      "verified_expert_kyc",
    ],
  });
}
