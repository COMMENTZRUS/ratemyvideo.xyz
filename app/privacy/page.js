import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata = {
  title: "Privacy Policy",
};

export default function PrivacyPage() {
  return (
    <main className="site">
      <SiteHeader />
      <section className="card">
        <h1>Privacy Policy</h1>
        <p>
          ratemyvideo.xyz stores only the account details, uploaded video metadata, and review submissions required to
          operate the feedback studio. Authentication is handled through Privy, media storage through Vercel Blob, and
          optional public feedback threads through Comment Protocol.
        </p>
        <p>
          <strong>Analytics (Fair Trade Data Protocol — FTDP v1.7.0):</strong> In production, when configured,
          ratemyvideo.xyz uses the Fair Trade Data Protocol (FTDP v1.7.0) SDK to measure anonymized page views, clicks,
          and scroll depth. Form inputs (including private access codes, direct messages, and emails) and browser
          cookies are explicitly excluded from analytics capture (<code>forms: false</code>, <code>cookies: false</code>).
        </p>
        <p className="muted">
          Note: Public pages and leaderboards use anonymized handles and never display personal email addresses. Before
          commercial launch, replace this summary with a counsel-approved privacy policy.
        </p>
        <p>
          <Link href="/">Home</Link> · <Link href="/terms">Terms</Link>
        </p>
      </section>
    </main>
  );
}
