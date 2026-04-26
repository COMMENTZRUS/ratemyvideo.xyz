import Link from "next/link";

export default function PrivacyPage() {
  return (
    <main className="site section card">
      <h1>Privacy</h1>
      <p>
        Placeholder privacy notice. Replace with counsel-approved policy covering Privy, Vercel, Neon, uploaded media,
        and reviewer-generated content.
      </p>
      <p>
        <Link href="/">Home</Link> · <Link href="/admin">Admin</Link>
      </p>
    </main>
  );
}
