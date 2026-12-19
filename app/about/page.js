import Link from "next/link";
import styles from "./about.module.css";

export const metadata = {
  title: "About — How Stablecoins Move Through RateMyVideo",
  description:
    "An illustrated, plain-English guide to how digital dollars (USDC) flow from a creator's video bounty into reviewers' wallets on Solana, Base, and Ethereum.",
};

const STEPS = [
  {
    num: 1,
    title: "Creator drops a video & asks a clear question",
    body: "Upload any cut (.mp4, .mov, .webm) on ratemyvideo.xyz and tell viewers what to focus on—like \"Does the first 5 seconds hook you?\" or \"Is the pacing too fast?\"",
  },
  {
    num: 2,
    title: "Creator sets a USDC bounty & locks it in the escrow vault",
    body: "Choose a pool ($10 to $1000 USDC) and pick who wins (Top 10, Top 20, Top 40, or Top 100 commenters). Funding locks the digital dollars into RateMyVideo's escrow vault.",
  },
  {
    num: 3,
    title: "Viewers watch the video & post signed feedback",
    body: "Every published video gets a clean shareable link with Comment Protocol comments automatically embedded below the player. Reviewers score Hook, Pacing, Clarity, Emotion, and Conversion, plus timestamped notes.",
  },
  {
    num: 4,
    title: "AI pre-ranks reviews & the creator gets the final say",
    body: "Instead of rewarding lazy spam like \"5/5 great video!\", our AI analyzes relevance and user effort to pre-rank comments inside the embedded Comment Protocol widget with upvote arrows—and the video creator has the final say to re-rank whichever comments were most helpful.",
  },
  {
    num: 5,
    title: "Creator clicks Finish Campaign to distribute the prize pool",
    body: "Once the creator confirms the final ranking and clicks Finish Campaign, 3.5% goes to RateMyVideo as the platform fee and the remaining 96.5% is divided to the exact penny and sent straight to the winners' USDC wallets—with a public receipt anyone can check.",
  },
];

const SCORE_WEIGHTS = [
  { name: "Depth & Specificity", pct: 45 },
  { name: "All 5 Score Categories", pct: 25 },
  { name: "Reviewer Credibility", pct: 15 },
  { name: "Nuanced Ratings", pct: 10 },
  { name: "\"Keep Watching?\" Call", pct: 5 },
];

const GLOSSARY = [
  {
    term: "USDC (Stablecoin)",
    def: "A digital U.S. dollar designed to stay worth $1.00 at all times, backed 1:1 by cash and U.S. Treasuries.",
  },
  {
    term: "Privy Wallet",
    def: "Your simple sign-in and built-in digital purse that holds and receives USDC—usable with just an email login.",
  },
  {
    term: "Escrow Vault",
    def: "A transparent holding account that locks a creator's bounty safely until feedback is scored and paid out.",
  },
  {
    term: "Solana & Base / Ethereum",
    def: "The two payment highways RateMyVideo uses to move USDC quickly and verify receipts publicly.",
  },
  {
    term: "Micro-USDC",
    def: "One-millionth of a dollar ($0.000001), used under the hood so payouts divide cleanly without rounding errors.",
  },
  {
    term: "Platform Fee (3.5%)",
    def: "RateMyVideo's flat share of each bounty (350 basis points), leaving 96.5% for winning reviewers.",
  },
  {
    term: "Transaction Hash (Receipt)",
    def: "A unique tracking number—like a FedEx tracking code—that proves on Solscan or Basescan that money arrived.",
  },
  {
    term: "On-Chain Settlement",
    def: "Final delivery of USDC directly to winners' wallets on the public blockchain—no waiting days for bank clearance.",
  },
  {
    term: "Comment Protocol",
    def: "The embedded, cryptographically signed comment thread attached automatically below every shared video link.",
  },
  {
    term: "MultiSplitter",
    def: "Smart payout routing software that divides one creator pool cleanly among multiple winners in a single flow.",
  },
];

export default function AboutPage() {
  return (
    <main className={styles.shell}>
      <header className={styles.topbar}>
        <Link href="/" className={styles.brand}>
          <span className={styles.brandDot} aria-hidden="true" />
          <span>ratemyvideo.xyz</span>
        </Link>
        <div className={styles.navActions}>
          <Link href="/" className={styles.btnPrimary}>
            + Post a Video
          </Link>
        </div>
      </header>

      {/* Hero */}
      <section className={styles.hero}>
        <span className={styles.heroPill}>Plain-English Money Guide</span>
        <h1 className={styles.heroTitle}>How Stablecoins Move Through RateMyVideo</h1>
        <p className={styles.heroSub}>
          An illustrated, zero-jargon explainer showing how digital dollars (USDC) flow from a creator&apos;s video
          bounty into reviewers&apos; wallets—fast, fairly, and transparently.
        </p>
        <div className={styles.heroCtas}>
          <Link href="/" className={styles.btnWhite}>
            Drop a Video Now →
          </Link>
        </div>
      </section>

      {/* Section 1: What is USDC */}
      <section className={styles.sectionCard}>
        <div className={styles.artFrame}>
          <img
            src="/about/cover.jpg"
            alt="Creator holding a video card while a digital dollar coin flows to smiling video reviewers"
          />
        </div>
        <p className={styles.kicker}>Start Here</p>
        <h2 className={styles.secTitle}>Wait — what is a stablecoin (USDC)?</h2>
        <p className={styles.lead} style={{ marginBottom: 0 }}>
          Think of <strong>USDC</strong> as a <strong>digital dollar bill</strong> that travels at internet speed.
          Unlike Bitcoin or other crypto whose price jumps up and down,{" "}
          <strong>1 USDC is always designed to equal $1.00 U.S. dollar</strong> (backed 1:1 by cash and short-term
          U.S. Treasuries). There are no 3-day bank delays, no international wire fees, and no surprise exchange
          swings—just regular dollars that work 24/7 anywhere on Earth.
        </p>
        <div className={styles.statRow}>
          <div className={styles.statBox}>
            <div className={styles.statBig}>1 USDC = $1</div>
            <div className={styles.statLbl}>Steady dollar value, zero price-chart stress</div>
          </div>
          <div className={styles.statBox}>
            <div className={styles.statBig}>96.5% to Reviewers</div>
            <div className={styles.statLbl}>Flat 3.5% platform fee keeps the lights on</div>
          </div>
          <div className={styles.statBox}>
            <div className={styles.statBig}>Really Fast Rails</div>
            <div className={styles.statLbl}>Works with Solana USDC &amp; Base / Ethereum USDC</div>
          </div>
        </div>
      </section>

      {/* Section 2: The 5-Step Journey */}
      <section className={styles.sectionCard}>
        <p className={styles.kicker}>Step-by-Step Money Flow</p>
        <h2 className={styles.secTitle}>The 5-Step Journey of a Video Bounty</h2>
        <p className={styles.lead}>
          Imagine placing $25 inside a <strong>locked glass tip jar</strong> on the table before asking friends to
          review your movie trailer. Everyone can see the real money inside, nobody can run off with it, and once the
          best notes are in, the jar automatically pays the top reviewers.
        </p>
        <div className={styles.artFrame}>
          <img
            src="/about/escrow.jpg"
            alt="Transparent glass escrow jar collecting USDC from a video upload and distributing it to three reviewer wallets"
          />
        </div>
        <div className={styles.stepList}>
          {STEPS.map((s) => (
            <div key={s.num} className={styles.stepItem}>
              <span className={styles.stepNum}>{s.num}</span>
              <div>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Exact Math & Fair Scoring */}
      <section className={styles.sectionCard}>
        <p className={styles.kicker}>Zero Hidden Fees · Exact-Penny Accounting</p>
        <h2 className={styles.secTitle}>Following Every Penny of a Bounty</h2>
        <p className={styles.lead}>
          USDC divides down to six decimal places (&ldquo;micro-USDC&rdquo;—like slicing a single penny into ten
          thousand pieces). RateMyVideo runs exact integer math so the platform fee plus every winner&apos;s payout{" "}
          <strong>always equals 100.00% of the locked pool</strong>.
        </p>

        <div className={styles.twoCol}>
          <div className={styles.mathCard}>
            <div className={styles.mathHead}>
              <span className={styles.mathTitle}>Popular Pool · Top 10 Winners</span>
              <span className={styles.mathTotal}>$200.00</span>
            </div>
            <div className={styles.barStack} aria-hidden="true">
              <div className={styles.barNet} />
              <div className={styles.barFee} />
            </div>
            <div className={styles.mathLine}>
              <span>Creator locks in vault</span>
              <strong>$200.00 USDC</strong>
            </div>
            <div className={styles.mathLine}>
              <span>Platform fee (3.5%)</span>
              <strong>$7.00 USDC</strong>
            </div>
            <div className={styles.mathLine}>
              <span>Net commenter pool (96.5%)</span>
              <strong>$193.00 USDC</strong>
            </div>
            <div className={styles.mathHighlight}>
              <span>Each of Top 10 reviewers gets</span>
              <span>$19.30 USDC</span>
            </div>
            <div className={styles.mathCheck}>
              Check: $19.30 × 10 + $7.00 = <strong>$200.00 exact</strong>
            </div>
          </div>

          <div className={styles.mathCard}>
            <div className={styles.mathHead}>
              <span className={styles.mathTitle}>Pro Launch Pool · Top 20 Winners</span>
              <span className={styles.mathTotal}>$500.00</span>
            </div>
            <div className={styles.barStack} aria-hidden="true">
              <div className={styles.barNet} />
              <div className={styles.barFee} />
            </div>
            <div className={styles.mathLine}>
              <span>Creator locks in vault</span>
              <strong>$500.00 USDC</strong>
            </div>
            <div className={styles.mathLine}>
              <span>Platform fee (3.5%)</span>
              <strong>$17.50 USDC</strong>
            </div>
            <div className={styles.mathLine}>
              <span>Net commenter pool (96.5%)</span>
              <strong>$482.50 USDC</strong>
            </div>
            <div className={styles.mathHighlight}>
              <span>Each of Top 20 reviewers gets</span>
              <span>$24.12–$24.13 USDC</span>
            </div>
            <div className={styles.mathCheck}>
              Check: ($24.13 × 10) + ($24.12 × 10) + $17.50 = <strong>$500.00 exact</strong>
            </div>
          </div>
        </div>

        <div className={styles.subBox}>
          <h3>How RateMyVideo Picks Winners (Without Letting Spam Win)</h3>
          <p>
            If a site paid everyone who clicked &ldquo;5 stars,&rdquo; bots would flood every video. Instead, our
            system first ranks comments using <strong>AI analysis of relevance and user effort</strong> across five
            anti-spam quality signals—and <strong>never gives extra points for flattering 5/5 spam</strong>:
          </p>
          <div className={styles.weightList}>
            {SCORE_WEIGHTS.map((w) => (
              <div key={w.name} className={styles.weightRow}>
                <span className={styles.weightName}>{w.name}</span>
                <div className={styles.weightTrack}>
                  <div className={styles.weightFill} style={{ width: `${w.pct}%` }} />
                </div>
                <span className={styles.weightPct}>{w.pct}%</span>
              </div>
            ))}
          </div>
          <div className={styles.curationFlow}>
            <div className={styles.curationStep}>
              <span className={styles.curationBadge}>1 · AI Pre-Rank</span>
              <p>
                Comments are automatically ordered by AI analysis of relevance, depth, specificity, and user effort.
              </p>
            </div>
            <div className={styles.curationStep}>
              <span className={styles.curationBadge}>2 · Comment Protocol Widget</span>
              <p>
                Those ranked comments appear directly inside the embedded Comment Protocol widget with the same
                familiar upvote arrows.
              </p>
            </div>
            <div className={styles.curationStep}>
              <span className={styles.curationBadge}>3 · Creator Final Say</span>
              <p>
                The video creator can re-rank comments based on what feedback was most helpful, then click{" "}
                <strong>Finish Campaign</strong> to lock the final order and distribute the prize pool.
              </p>
            </div>
          </div>
        </div>

        <div className={`${styles.subBox} ${styles.tintBox}`}>
          <h3>Two Ways to Split Payouts: Equal or Weighted by Rank</h3>
          <p>
            Creators can choose between two transparent payout modes: <strong>Equal split</strong> (every winner in the
            Top 10, 20, 40, or 100 pool receives the same share) or <strong>Weighted by rank</strong> (the #1 ranked
            comment earns <strong>3× the average payout</strong> and payouts taper smoothly down to{" "}
            <strong>1/3 of the average</strong> for the last ranked winner in the top pool). Both keep RateMyVideo&apos;s
            flat <strong>3.5% fee</strong> and send <strong>96.5% directly to commenters</strong>.
          </p>
        </div>
      </section>

      {/* Section 4: Dual-Chain Highways */}
      <section className={styles.sectionCard}>
        <p className={styles.kicker}>Dual-Chain USDC Support</p>
        <h2 className={styles.secTitle}>Same Digital Dollar, Two Fast Highways</h2>
        <p className={styles.lead}>
          Just like you can send the exact same $20 bill through Venmo or Zelle depending on what&apos;s already on your
          phone, RateMyVideo lets creators and reviewers move USDC over either <strong>Solana</strong> or{" "}
          <strong>Base / Ethereum</strong>.
        </p>

        <div className={styles.artFrame}>
          <img
            src="/about/highways.jpg"
            alt="Two parallel glowing digital highways carrying USDC coins to a video play screen"
          />
        </div>

        <div className={styles.twoCol}>
          <div className={`${styles.railCard} ${styles.railSol}`}>
            <span className={`${styles.railTag} ${styles.railTagSol}`}>Express Lane · SPL USDC</span>
            <h3>Solana USDC</h3>
            <p>Built for rapid micro-payouts where speed and near-zero fees matter most.</p>
            <ul className={styles.railList}>
              <li>
                <strong>Speed:</strong> Typically settles in under 1 second.
              </li>
              <li>
                <strong>Network fee:</strong> Fractions of a penny (under $0.01).
              </li>
              <li>
                <strong>Wallets:</strong> Built-in Privy Solana wallet (auto-created on sign-in), Phantom, or Backpack.
              </li>
              <li>
                <strong>Public receipt:</strong> Instant verifiable link on Solscan.
              </li>
            </ul>
          </div>

          <div className={`${styles.railCard} ${styles.railEvm}`}>
            <span className={`${styles.railTag} ${styles.railTagEvm}`}>Classic Lane · ERC-20 USDC</span>
            <h3>Base &amp; Ethereum USDC</h3>
            <p>Ideal if you already hold USDC on Coinbase, Base, or an Ethereum wallet.</p>
            <ul className={styles.railList}>
              <li>
                <strong>Speed:</strong> ~2 seconds on Base; ~12 seconds on Ethereum.
              </li>
              <li>
                <strong>Network fee:</strong> Pennies on Base; standard gas on Ethereum.
              </li>
              <li>
                <strong>Wallets:</strong> Built-in Privy EVM wallet, Coinbase Wallet, MetaMask, or Rabby.
              </li>
              <li>
                <strong>Public receipt:</strong> Verifiable on Basescan or Etherscan.
              </li>
            </ul>
          </div>
        </div>

        <div className={styles.flowWrap}>
          <h3>How a Payout Travels End-to-End</h3>
          <div className={styles.flowTrack}>
            <div className={styles.flowNode}>
              <div className={styles.flowNodeTitle}>Creator Wallet</div>
              <div className={styles.flowNodeSub}>Sends $25 USDC via Solana or Base/ETH</div>
            </div>
            <div className={styles.flowArrow} aria-hidden="true">
              →
            </div>
            <div className={`${styles.flowNode} ${styles.flowNodePrimary}`}>
              <div className={styles.flowNodeTitle}>Escrow Vault</div>
              <div className={styles.flowNodeSub}>Verifies full deposit &amp; locks until settled</div>
            </div>
            <div className={styles.flowArrow} aria-hidden="true">
              →
            </div>
            <div className={styles.flowNode}>
              <div className={styles.flowNodeTitle}>Payout Engine</div>
              <div className={styles.flowNodeSub}>Scores quality · 96.5% winners / 3.5% fee</div>
            </div>
            <div className={styles.flowArrow} aria-hidden="true">
              →
            </div>
            <div className={`${styles.flowNode} ${styles.flowNodeGreen}`}>
              <div className={styles.flowNodeTitle}>Winner Wallets</div>
              <div className={styles.flowNodeSub}>Direct USDC payout + public receipt</div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Safety & Guardrails */}
      <section className={styles.sectionCard}>
        <p className={styles.kicker}>Built-In Guardrails</p>
        <h2 className={styles.secTitle}>How Your Digital Dollars Stay Protected</h2>
        <p className={styles.lead}>
          Sending money online should feel safe even if you&apos;ve never touched crypto before. RateMyVideo builds four
          automatic safety checks right underneath the clean interface.
        </p>

        <div className={styles.artFrame}>
          <img
            src="/about/vault.jpg"
            alt="Frosted-glass digital safety vault protected by an emerald checkmark shield, padlock, and receipt"
          />
        </div>

        <div className={styles.twoCol}>
          <div className={styles.safetyCard}>
            <div className={styles.safetyIcon} aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
            <h3>1. Verified Before You Review</h3>
            <p>
              Before funding is marked &ldquo;Live,&rdquo; RateMyVideo checks the actual blockchain transaction receipt
              (token mint, recipient vault, and exact USDC amount). Reviewers never have to guess whether a creator
              really funded the prize.
            </p>
          </div>

          <div className={styles.safetyCard}>
            <div className={styles.safetyIcon} aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="1" x2="12" y2="23" />
                <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </div>
            <h3>2. Zero Overdraft Math</h3>
            <p>
              The settlement engine enforces a hard mathematical invariant: every winner&apos;s share plus the 3.5% fee
              can <strong>never</strong> exceed the funded escrow balance. Even leftover rounding pennies are
              distributed cleanly and predictably.
            </p>
          </div>

          <div className={styles.safetyCard}>
            <div className={styles.safetyIcon} aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              </svg>
            </div>
            <h3>3. Wrong-Address Guardrails</h3>
            <p>
              Sending money to a broken address is a classic crypto nightmare. RateMyVideo validates every
              destination—automatically rejecting empty/zero EVM addresses and blocking non-human Solana program IDs so
              funds never get trapped.
            </p>
          </div>

          <div className={styles.safetyCard}>
            <div className={styles.safetyIcon} aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
              </svg>
            </div>
            <h3>4. Public, Permanent Receipts</h3>
            <p>
              Every review posted through Comment Protocol is cryptographically signed, and every funded bounty or
              settled payout generates a public transaction link (Solscan / Basescan / Etherscan) that anyone can
              inspect forever.
            </p>
          </div>
        </div>

        <div className={`${styles.subBox} ${styles.tintBox}`}>
          <h3>No Crypto Wallet Yet? No Problem.</h3>
          <p>
            When you sign in to RateMyVideo with your email via <strong>Privy</strong>, an embedded wallet can be
            created for you automatically in the background—no browser extensions or 12-word seed phrases required just
            to get started. Power users can also connect Phantom, MetaMask, Backpack, or Rabby anytime.
          </p>
        </div>
      </section>

      {/* Section 6: Plain-English Glossary */}
      <section className={styles.sectionCard}>
        <p className={styles.kicker}>Plain-English Dictionary</p>
        <h2 className={styles.secTitle}>Every Term Explained in One Sentence</h2>
        <p className={styles.lead}>
          If you ever see a web3 term while funding a bounty or claiming a payout, here is what it actually means in
          everyday English.
        </p>

        <div className={styles.twoCol}>
          {GLOSSARY.map((item) => (
            <div key={item.term} className={styles.glossItem}>
              <div className={styles.glossTerm}>{item.term}</div>
              <div className={styles.glossDef}>{item.def}</div>
            </div>
          ))}
        </div>

        <div className={styles.ctaBanner}>
          <div>
            <h2>Ready to test your next video?</h2>
            <p>1. Drop your cut · 2. Pick a USDC bounty (or start free) · 3. Share your link for instant feedback.</p>
          </div>
          <Link href="/" className={styles.ctaBtnWhite}>
            Start on ratemyvideo.xyz →
          </Link>
        </div>
      </section>

      <footer className={styles.footer}>
        <span>ratemyvideo.xyz · Drop a video. Pay for instant feedback.</span>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
          <Link href="/">Home</Link>
          <Link href="/dashboard">Advanced Studio</Link>
          <Link href="/discover">Discover</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </div>
      </footer>
    </main>
  );
}
