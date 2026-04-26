import Link from "next/link";

export default function TermsPage() {
  return (
    <main className="site section card">
      <h1>Terms of Service</h1>
      <p>
        Placeholder terms for the feedback marketplace. Replace with counsel-approved terms covering payments (when
        enabled), UGC, copyright, and dispute resolution.
      </p>
      <p>
        <Link href="/">Home</Link> · <Link href="/admin">Admin</Link>
      </p>
    </main>
  );
}
