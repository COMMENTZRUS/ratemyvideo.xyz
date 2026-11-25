import { NextResponse } from "next/server";
import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  getEscrowTreasuryAddress,
  getSolanaNetwork,
  getSolanaRpcUrl,
  solanaConfigured,
  solanaPayoutsConfigured,
} from "@/lib/solana/config.js";
import { getCommentProtocolServerOrigin } from "@/lib/commentProtocol/constants.js";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { rateLimitKey } from "@/lib/api/helpers";

function panBase() {
  return (
    process.env.PANORAMA_API_BASE_URL ||
    process.env.NEXT_PUBLIC_PANORAMA_MARKET_API ||
    "https://panorama-market-api.vercel.app"
  ).replace(/\/$/, "");
}

export async function GET(req) {
  if (!checkRateLimit(rateLimitKey(req, "rmv_ecosystem_status"), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const appId = (process.env.NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID || "ratemyvideo").trim();
  let commentProtocol = { ok: false, appId, status: 0 };
  try {
    const res = await fetch(
      `${getCommentProtocolServerOrigin()}/api/v1/apps/${encodeURIComponent(appId)}/comments/recent?limit=1`,
      { cache: "no-store", signal: AbortSignal.timeout(6_000) },
    );
    commentProtocol = { ok: res.ok, appId, status: res.status };
  } catch {
    commentProtocol = { ok: false, appId, status: 0, error: "fetch_failed" };
  }

  let panorama = {
    playbackOk: false,
    serverConfigured: Boolean(process.env.PANORAMA_API_KEY && process.env.PANORAMA_API_BASE_URL),
    demoVideoId: "cv_rmv_showcase",
  };
  try {
    const res = await fetch(
      `${panBase()}/v1/creator-videos/by-external/ratemyvideo/showcase/playback`,
      { cache: "no-store", signal: AbortSignal.timeout(6_000) },
    );
    panorama.playbackOk = res.ok;
    panorama.playbackStatus = res.status;
  } catch {
    panorama.playbackOk = false;
    panorama.playbackStatus = 0;
  }

  const treasuryAddress = getEscrowTreasuryAddress();
  const solana = {
    configured: solanaConfigured(),
    payoutsConfigured: solanaPayoutsConfigured(),
    network: getSolanaNetwork(),
    treasuryAddress: treasuryAddress || null,
    treasuryBalanceSol: null,
    treasuryBalanceOk: false,
  };
  if (solana.configured && treasuryAddress) {
    try {
      const conn = new Connection(getSolanaRpcUrl(), "confirmed");
      const lamports = await conn.getBalance(new PublicKey(treasuryAddress));
      const sol = lamports / LAMPORTS_PER_SOL;
      solana.treasuryBalanceSol = Number(sol.toFixed(4));
      solana.treasuryBalanceOk = lamports > 0;
    } catch {
      solana.error = "balance_fetch_failed";
    }
  }

  const allGreen =
    commentProtocol.ok && panorama.playbackOk && solana.configured && solana.treasuryBalanceOk;

  return NextResponse.json({
    ok: true,
    allGreen,
    service: "ratemyvideo-ecosystem",
    commentProtocol,
    panorama,
    solana,
    publisherId: (process.env.NEXT_PUBLIC_PANORAMA_PUBLISHER_ID || "pub_ratemyvideo").trim(),
    placementId: (process.env.NEXT_PUBLIC_PANORAMA_PLACEMENT_ID || "demo-video-preroll-rmv").trim(),
    timestamp: new Date().toISOString(),
  });
}
