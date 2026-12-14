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
        <h1>test videos before you publish.</h1>
        <p className="lede">
          A faster, structured feedback loop for creators and brands. Upload your cut, collect weighted notes on hook
          and pacing, compare A/B variants, and reward top reviewers.
        </p>
        <p className="muted" style={{ marginTop: "-0.35rem", marginBottom: "0.9rem" }}>
          built for ad creatives, short-form teams, trailer editors, and founders shipping video weekly
        </p>
        <div className="cta-row">
          <Link className="btn btn-primary" href="/dashboard">
            Publish video link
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
