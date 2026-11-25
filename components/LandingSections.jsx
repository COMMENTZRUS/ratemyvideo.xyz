import Link from "next/link";

export function LandingSections() {
  return (
    <>
      <section className="section grid-2">
        <article className="card">
          <h2>why creators use this</h2>
          <p className="muted">reduce guesswork before posting or spending on distribution.</p>
          <ul>
            <li>weighted scoring on hook, pacing, clarity, emotion, and conversion</li>
            <li>drop-off signal: would viewers keep watching?</li>
            <li>AI summaries and readiness scores in one workspace</li>
          </ul>
        </article>
        <article className="card">
          <h2>for teams &amp; brands</h2>
          <p className="muted">replace ad-hoc focus groups with faster iterations.</p>
          <ul>
            <li>A/B tests for full cuts and opening hooks</li>
            <li>thumbnail + title click tests with live vote tallies</li>
            <li>exportable Premiere marker CSVs for editors</li>
          </ul>
        </article>
      </section>

      <section className="section card">
        <h2>how it works</h2>
        <ol>
          <li>
            <strong>sign in</strong> with Privy and enter the studio.
          </li>
          <li>
            <strong>upload a cut</strong>, set goals, choose full-video or hook-only review, and optionally attach a
            Solana bounty.
          </li>
          <li>
            <strong>collect signal</strong> from peer reviewers, compare variants, and ship the strongest edit.
          </li>
        </ol>
      </section>

      <section className="section card">
        <h2>built-in reviewer incentives</h2>
        <p>
          ratemyvideo.xyz pairs structured creator workflows with portable reviewer reputation, Comment Protocol signed
          threads, Panorama creator playback, and Solana/Privy bounty escrow &amp; settlement.
        </p>
      </section>

      <section className="section grid-2">
        <article className="card" id="upload">
          <h2>creator stack</h2>
          <p>run your pre-launch loop in one place.</p>
          <ul>
            <li>A/B cut testing + readiness scores</li>
            <li>cached AI feedback summaries + Premiere export</li>
            <li>Solana bounty funding and winner settlement</li>
          </ul>
        </article>
        <article className="card" id="reviewers">
          <h2>reviewer stack</h2>
          <p>build portable reputation from constructive critiques.</p>
          <ul>
            <li>structured scoring + credibility tracking</li>
            <li>reviewer specialties and Solana payout wallets</li>
            <li>signed feedback threads via Comment Protocol</li>
          </ul>
        </article>
      </section>

      <footer className="section footer" id="campaign">
        <p>
          ratemyvideo.xyz · <Link href="/dashboard">dashboard</Link> · <Link href="/discover">discover</Link> ·{" "}
          <Link href="/demo">demo</Link> · <Link href="/privacy">privacy</Link> · <Link href="/terms">terms</Link>
        </p>
      </footer>
    </>
  );
}
