import Link from "next/link";
import { ProtocolShowcase } from "@/components/ProtocolShowcase";
import { LandingSections } from "@/components/LandingSections";
import { HomePrivyActions } from "@/components/HomePrivyActions";

export function LandingPage({ hasPrivy }) {
  return (
    <main className="site">
      <nav className="nav-top">
        <span className="muted">ratemyvideo.xyz</span>
        <div style={{ display: "flex", gap: "0.7rem", flexWrap: "wrap" }}>
          <Link href="/demo">demo</Link>
          <Link href="/discover">discover</Link>
          <Link href="/dashboard">dashboard</Link>
        </div>
      </nav>

      <ProtocolShowcase compact />

      <header className="hero section">
        <p className="eyebrow">calm feedback, sharp decisions</p>
        <h1>test videos before you publish.</h1>
        <p className="lede">
          A lighter, faster feedback loop for creators and brands. Upload your cut, collect structured notes, compare
          variants, and decide what to ship.
        </p>
        <p className="muted" style={{ marginTop: "-0.35rem", marginBottom: "0.9rem" }}>
          built for ad creatives, short-form teams, trailer editors, and founders shipping content weekly
        </p>
        <div className="cta-row">
          <Link className="btn btn-primary" href="/dashboard">
            start reviewing
          </Link>
          <Link className="btn btn-secondary" href="/discover">
            browse discover
          </Link>
          {hasPrivy ? (
            <HomePrivyActions />
          ) : (
            <p className="auth-status" style={{ margin: 0 }}>
              set <code style={{ fontSize: "0.85em" }}>NEXT_PUBLIC_PRIVY_APP_ID</code> on Vercel to enable Privy login.
            </p>
          )}
        </div>
      </header>

      <LandingSections />
    </main>
  );
}
