import Link from "next/link";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { listRmvContentReports } from "@/lib/db/repositories";

export const dynamic = "force-dynamic";

export default async function RmvAdminPage() {
  const session = await getSession();
  const allow = (process.env.RMV_ADMIN_PRIVY_USER_IDS || "").trim();
  if (!allow) {
    return (
      <main className="dashboard">
        <h1>Admin locked</h1>
        <p>
          Set <code>RMV_ADMIN_PRIVY_USER_IDS</code> to a comma-separated list of Privy user IDs to enable the
          moderation queue.
        </p>
        <Link href="/">Home</Link>
      </main>
    );
  }
  if (!session?.privyUserId || !isRmvAdmin(session.privyUserId)) {
    return (
      <main className="dashboard">
        <h1>Forbidden</h1>
        <p>Your account is not allow-listed for admin access.</p>
        <Link href="/">Home</Link>
      </main>
    );
  }

  const reports = await listRmvContentReports(200);

  return (
    <main className="dashboard">
      <h1>RateMyVideo admin</h1>
      <p>
        <Link href="/">Home</Link> · <Link href="/dashboard">Dashboard</Link> · <Link href="/privacy">Privacy</Link> ·{" "}
        <Link href="/terms">Terms</Link>
      </p>
      <section className="panel">
        <h2>Content reports</h2>
        {reports.length === 0 ? (
          <p className="muted">No reports yet.</p>
        ) : (
          <ul style={{ paddingLeft: "1.1rem" }}>
            {reports.map((r) => (
              <li key={r.id} style={{ marginBottom: 12 }}>
                <strong>{r.status}</strong> · {r.target_type} <code>{r.target_id}</code>
                <div>{r.reason}</div>
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  {r.created_at || r.createdAt}
                </div>
                {r.status === "open" ? (
                  <form action="/api/admin/report-status" method="post" style={{ marginTop: 6 }}>
                    <input type="hidden" name="reportId" value={r.id} />
                    <input type="hidden" name="status" value="reviewed" />
                    <button className="btn btn-secondary" type="submit">
                      Mark reviewed
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
