import { NextResponse } from "next/server";

function cpBase() {
  return (
    process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ||
    process.env.COMMENT_PROTOCOL_API_URL ||
    "https://commentprotocol.com"
  ).replace(/\/$/, "");
}

function panBase() {
  return (
    process.env.NEXT_PUBLIC_PANORAMA_MARKET_API ||
    process.env.PANORAMA_API_BASE_URL ||
    "https://panorama-market-api.vercel.app"
  ).replace(/\/$/, "");
}

export async function GET() {
  const appId = (process.env.NEXT_PUBLIC_RMV_COMMENT_PROTOCOL_APP_ID || "ratemyvideo").trim();
  let commentProtocol = { ok: false, appId, status: 0 };
  try {
    const res = await fetch(`${cpBase()}/api/v1/apps/${encodeURIComponent(appId)}/comments/recent?limit=1`, {
      cache: "no-store",
    });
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
      { cache: "no-store" },
    );
    panorama.playbackOk = res.ok;
    panorama.playbackStatus = res.status;
  } catch {
    panorama.playbackOk = false;
    panorama.playbackStatus = 0;
  }

  return NextResponse.json({
    ok: true,
    service: "ratemyvideo-ecosystem",
    commentProtocol,
    panorama,
    publisherId: (process.env.NEXT_PUBLIC_PANORAMA_PUBLISHER_ID || "pub_ratemyvideo").trim(),
    placementId: (process.env.NEXT_PUBLIC_PANORAMA_PLACEMENT_ID || "demo-video-preroll-rmv").trim(),
    timestamp: new Date().toISOString(),
  });
}
