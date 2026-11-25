import Link from "next/link";
import { getSession } from "@/lib/auth/session";
import { isRmvAdmin } from "@/lib/auth/rmvAdmin";
import { listRmvContentReports } from "@/lib/db/repositories";
import { SiteHeader } from "@/components/SiteHeader";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Admin Moderation",
  robots: { index: false, follow: false },
};

export default async function RmvAdminPage() {
  const session = await getSession();
  const allow = (process.env.RMV_ADMIN_PRIVY_USER_IDS || "").trim();
  if (!allow) {
    return (
      <main className="dashboard">
        <SiteHeader />
        <section className="panel">
          <h1>Admin locked</h1>
          <p className="muted">Moderation access is disabled on this deployment.</p>
          <Link href="/" className="btn btn-secondary">
            Return home
          </Link>
        </section>
      </main>
    );
  }
  if (!session?.privyUserId || !isRmvAdmin(session.privyUserId)) {
    return (
      <main className="dashboard">
        <SiteHeader />
        <section className="panel">
          <h1>Forbidden</h1>
          <p className="muted">Your account is not allow-listed for admin access.</p>
          <Link href="/" className="btn btn-secondary">
            Return home
          </Link>
        </section>
      </main>
    );
  }

  const reports = await listRmvContentReports(200);

  return (
    <main className="dashboard">
      <SiteHeader />
      <h1>Moderation queue</h1>
      <section className="panel">
        <h2>Content reports ({reports.length})</h2>
        {reports.length === 0 ? (
          <p className="muted">No reports yet.</p>
        ) : (
          reports.map((r) => (
            <div key={r.id} className="item-card">
              <div className="item-card__head">
                <div>
                  <span className={r.status === "open" ? "badge badge--warn" : "badge badge--ok"}>
                    {r.status}
                  </span>{" "}
                  <strong>{r.target_type}</strong> <code>{r.target_id}</code>
                  <p style={{ margin: "0.35rem 0 0" }}>{r.reason}</p>
                  {r.notes ? <p className="muted">{r.notes}</p> : null}
                  <p className="muted" style={{ margin: "0.25rem 0 0" }}>
                    {r.created_at ? new Date(r.created_at).toLocaleString() : ""}
                  </p>
                </div>
                {r.status === "open" ? (
                  <div className="cta-row">
                    <form action="/api/admin/report-status" method="post">
                      <input type="hidden" name="reportId" value={r.id} />
                      <input type="hidden" name="status" value="reviewed" />
                      <button className="btn btn-sm btn-primary" type="submit">
                        Mark reviewed
                      </button>
                    </form>
                    <form action="/api/admin/report-status" method="post">
                      <input type="hidden" name="reportId" value={r.id} />
                      <input type="hidden" name="status" value="dismissed" />
                      <button className="btn btn-sm btn-secondary" type="submit">
                        Dismiss
                      </button>
                    </form>
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
      </section>
    </main>
  );
}
