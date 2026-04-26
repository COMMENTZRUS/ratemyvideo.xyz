import './App.css'

function App() {
  return (
    <main className="site">
      <header className="hero section">
        <p className="eyebrow">RateMyVideo.xyz</p>
        <h1>Pay real reviewers. Get real feedback. Before you publish.</h1>
        <p className="lede">
          Upload your video, choose a review package, and get structured feedback from verified film reviewers, editors, and creators.
          Fast. Affordable. Crypto-native.
        </p>
        <div className="cta-row">
          <a className="btn btn-primary" href="#upload">Upload Video</a>
          <a className="btn btn-secondary" href="#reviewers">Browse Reviewers</a>
        </div>
      </header>

      <section className="section card">
        <h2>Business Summary</h2>
        <p>
          ratemyvideo.xyz is a crypto-native feedback marketplace where creators upload videos and pay verified reviewers to provide structured critiques.
          A user can upload a short film, ad, trailer, YouTube cut, pitch video, or social clip and pay, for example, $100 for feedback from 100 verified reviewers.
        </p>
        <p>
          The platform uses Privy login so users can sign in with email/social accounts while still accessing embedded crypto wallets.
          Creator payments go into escrow, reviewers are paid per completed review, and feedback quality is scored to build reviewer reputation over time.
        </p>
        <ul>
          <li>Core users: creators, paid reviewers, studios/agencies/brands.</li>
          <li>Revenue model: take rate, premium pools, subscriptions, sponsored rounds, and insights.</li>
        </ul>
      </section>

      <section className="section card">
        <h2>Executive Summary</h2>
        <p>
          ratemyvideo.xyz is a marketplace for paid video feedback that helps creators answer one question before publishing: is this video actually good?
          Instead of biased friends, slow agencies, or noisy comments, creators get structured notes from verified reviewers at scale.
        </p>
        <p>
          Typical flow: upload video, pay $100, receive feedback from 100 verified reviewers.
          Reviewers earn crypto per completed review, and the platform takes a transaction fee.
          Privy login reduces onboarding friction by combining familiar sign-in methods with embedded wallets.
        </p>
        <p>
          Long term, this can become the feedback layer for internet video across creators, brands, AI video tools, studios, and advertisers.
          Defensibility grows through reviewer reputation, workflow tools, and proprietary feedback intelligence.
        </p>
      </section>

      <section className="section card">
        <h2>Get feedback in 3 steps</h2>
        <ol>
          <li><strong>Upload your video:</strong> Drop a link or upload directly. Set goals like pacing, storytelling, and engagement.</li>
          <li><strong>Choose package:</strong> $25 for 25 reviewers, $100 for 100 reviewers, or custom expert panel.</li>
          <li><strong>Receive feedback:</strong> Timestamped notes, ratings, and insights in 24–72 hours.</li>
        </ol>
      </section>

      <section className="section grid-2">
        <article className="card" id="upload">
          <h2>For creators</h2>
          <p>Stop guessing if your video works. Test before launch and iterate with signal.</p>
          <ul>
            <li>Structured scorecards (story, pacing, clarity, hook)</li>
            <li>Timestamped comments and sentiment trends</li>
            <li>Aggregate ratings and actionable suggestions</li>
          </ul>
        </article>
        <article className="card" id="reviewers">
          <h2>For reviewers</h2>
          <p>Get paid in crypto to provide high-quality feedback.</p>
          <ul>
            <li>Quick reviews, deep reviews, and specialty tracks</li>
            <li>Reputation-based progression to premium campaigns</li>
            <li>Transparent on-platform performance history</li>
          </ul>
        </article>
      </section>

      <section className="section card">
        <h2>Built with Privy</h2>
        <ul>
          <li>One-click login (email, Google, X)</li>
          <li>Embedded wallet automatically provisioned</li>
          <li>Pay and earn in USDC or SOL</li>
          <li>Escrow and automatic reviewer disbursements</li>
        </ul>
      </section>

      <section className="section card">
        <h2>Who is this for?</h2>
        <div className="chips">
          <span>Indie filmmakers</span>
          <span>Brands & agencies</span>
          <span>AI creators</span>
          <span>Content creators</span>
          <span>Studios & launch teams</span>
        </div>
      </section>

      <section className="section card">
        <h2>The feedback layer for internet video</h2>
        <p>
          As AI-generated media and UGC explode, ratemyvideo.xyz becomes the place where videos are tested, refined, and improved before reaching the world.
        </p>
        <div className="cta-row">
          <a className="btn btn-primary" href="#upload">Upload Video</a>
          <a className="btn btn-secondary" href="#campaign">Start a Review Campaign</a>
        </div>
      </section>

      <footer className="section footer" id="campaign">
        <p>About · How it works · Become a reviewer · Pricing · Docs · Privacy · Terms</p>
      </footer>
    </main>
  )
}

export default App
