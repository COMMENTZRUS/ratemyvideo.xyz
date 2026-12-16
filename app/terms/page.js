import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata = {
  title: "Terms of Service",
};

export default function TermsPage() {
  return (
    <main className="site">
      <SiteHeader />
      <section className="card">
        <h1>Terms of Service</h1>
        <p>
          By uploading videos or submitting peer reviews on ratemyvideo.xyz, you confirm that you hold the necessary
          rights to your content and agree not to upload unlawful, infringing, or abusive material.
        </p>
        <p className="muted">
          Note: Before enabling real-money or mainnet bounty settlements, replace this summary with counsel-approved
          Terms of Service covering payouts, UGC licensing, copyright notices, and dispute resolution.
        </p>
        <p>
          <Link href="/">Home</Link> · <Link href="/privacy">Privacy</Link>
        </p>
      </section>
    </main>
  );
}
