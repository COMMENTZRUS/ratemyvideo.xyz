import Link from "next/link";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import { LandingSections } from "@/components/LandingSections";
import { HomePrivyActions } from "@/components/HomePrivyActions";
import { SiteHeader } from "@/components/SiteHeader";

export function LandingPage({ hasPrivy }) {
  return (
    <main className="site">
      <SiteHeader />

      <header className="hero section">
        <p className="eyebrow">1. upload video · 2. set ETH or Solana USDC bounty · 3. share link</p>
        <h1>upload a video. reward the sharpest feedback.</h1>
        <p className="lede">
          Built for video creators. Drop your cut, set an Ethereum or Solana USDC bounty for top commenters (3.5%
          platform fee), and publish a ready-to-share link with Comment Protocol comments automatically embedded.
        </p>
        <div className="cta-row" style={{ marginTop: "0.85rem" }}>
          <Link className="btn btn-cta-xl" href="/dashboard?new=1">
            + Add New Video
          </Link>
          <Link className="btn btn-secondary" href="/discover">
            Browse discover
          </Link>
          {hasPrivy ? <HomePrivyActions /> : null}
        </div>
      </header>

      <ProtocolShowcase compact />

      <LandingSections />
    </main>
  );
}
