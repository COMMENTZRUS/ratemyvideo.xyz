import Link from "next/link";
import { LandingSections } from "@/components/LandingSections";
import { HomePrivyActions } from "@/components/HomePrivyActions";

export function LandingPage({ hasPrivy }) {
  return (
    <main className="site">
      <nav className="nav-top">
        <Link href="/dashboard">Dashboard — upload &amp; requests</Link>
      </nav>

      <header className="hero section">
        <p className="eyebrow">RateMyVideo.xyz</p>
        <h1>Pay real reviewers. Get real feedback. Before you publish.</h1>
        <p className="lede">
          Upload your video, open a reviewer request, and collect structured feedback from other logged-in users.
          {hasPrivy ? " Built with Privy and Vercel Blob." : ""}
        </p>
        <div className="cta-row">
          <Link className="btn btn-primary" href="/dashboard">
            Go to dashboard
          </Link>
          {hasPrivy ? (
            <HomePrivyActions />
          ) : (
            <p className="auth-status" style={{ margin: 0 }}>
              Set <code style={{ fontSize: "0.85em" }}>NEXT_PUBLIC_PRIVY_APP_ID</code> on Vercel to enable Privy login
              here.
            </p>
          )}
        </div>
      </header>

      <LandingSections />
    </main>
  );
}
