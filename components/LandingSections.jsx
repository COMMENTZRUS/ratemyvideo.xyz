import Link from "next/link";

export function LandingSections() {
  return (
    <>
      <section className="section grid-2">
        <article className="card">
          <h2>why creators use this</h2>
          <p className="muted">reduce guesswork before posting or spending on distribution.</p>
          <ul>
            <li>weighted scoring on hook, pacing, clarity, emotion, conversion</li>
            <li>drop-off signal: would people keep watching?</li>
            <li>benchmark + readiness summaries in one place</li>
          </ul>
        </article>
        <article className="card">
          <h2>for teams & brands</h2>
          <p className="muted">replace ad-hoc focus groups with faster iterations.</p>
          <ul>
            <li>A/B tests for full cuts and hooks</li>
            <li>thumbnail + title click tests</li>
            <li>exportable notes for editing workflows</li>
          </ul>
        </article>
      </section>

      <section className="section card">
        <h2>how it works</h2>
        <ol>
          <li>
            <strong>connect account</strong> with Privy and open the dashboard.
          </li>
          <li>
            <strong>upload cut</strong>, define goals, and choose reviewer count / template.
          </li>
          <li>
            <strong>collect signal</strong> from reviewers, then compare variants and apply edits.
          </li>
        </ol>
      </section>

      <section className="section card">
        <h2>product today</h2>
        <p>
          ratemyvideo.xyz combines creator workflows, reviewer intelligence, and market mechanics in one interface.
          KYC + payout rails (Solana/Privy/Stripe) are scaffolded, and the dashboard already supports structured review
          templates, hook testing, A/B tests, summaries, and settlements.
        </p>
      </section>

      <section className="section grid-2">
        <article className="card" id="upload">
          <h2>creator stack</h2>
          <p>run your pre-launch loop in one place.</p>
          <ul>
            <li>campaign testing + readiness scores</li>
            <li>edit suggestions + benchmark snapshots</li>
            <li>bounty funding and settlement controls</li>
          </ul>
        </article>
        <article className="card" id="reviewers">
          <h2>reviewer stack</h2>
          <p>build portable reputation from higher-quality feedback.</p>
          <ul>
            <li>structured scoring + credibility growth</li>
            <li>profile specialties and payout rails</li>
            <li>live sessions, chat, and discovery visibility</li>
          </ul>
        </article>
      </section>

      <footer className="section footer" id="campaign">
        <p>
          ratemyvideo · <Link href="/dashboard">dashboard</Link> · <Link href="/discover">discover</Link> ·{" "}
          <Link href="/privacy">privacy</Link> · <Link href="/terms">terms</Link> · <Link href="/admin">admin</Link>
        </p>
      </footer>
    </>
  );
}
