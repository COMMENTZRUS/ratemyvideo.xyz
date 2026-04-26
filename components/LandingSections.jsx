import Link from "next/link";

export function LandingSections() {
  return (
    <>
      <section className="section card">
        <h2>How it works</h2>
        <ol>
          <li>
            <strong>Sign in</strong> with Privy, then open the dashboard.
          </li>
          <li>
            <strong>Upload a video</strong> to Blob, save it, and publish a <strong>review request</strong> with goals
            and how many reviewers you want.
          </li>
          <li>
            <strong>Reviewers</strong> browse open requests, watch your file, and submit one critique each. When the
            target count is hit, the request closes automatically.
          </li>
        </ol>
      </section>

      <section className="section card">
        <h2>Business summary</h2>
        <p>
          ratemyvideo.xyz is a crypto-native feedback marketplace where creators upload videos and pay verified reviewers
          to provide structured critiques. This build ships the creator upload + reviewer request loop; payments and
          escrow can layer on next.
        </p>
      </section>

      <section className="section grid-2">
        <article className="card" id="upload">
          <h2>For creators</h2>
          <p>Upload, set goals, and invite the crowd to comment with signal.</p>
          <ul>
            <li>Structured written reviews</li>
            <li>Per-request reviewer caps</li>
            <li>Your videos stay under your account</li>
          </ul>
        </article>
        <article className="card" id="reviewers">
          <h2>For reviewers</h2>
          <p>Open requests from other creators and leave one review each.</p>
          <ul>
            <li>Watch the Blob-hosted file</li>
            <li>Submit detailed feedback</li>
            <li>Reputation-friendly single submission per request</li>
          </ul>
        </article>
      </section>

      <footer className="section footer" id="campaign">
        <p>
          RateMyVideo · <Link href="/dashboard">Dashboard</Link> · <Link href="/discover">Discover</Link> ·{" "}
          <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> · <Link href="/admin">Admin</Link>
        </p>
      </footer>
    </>
  );
}
