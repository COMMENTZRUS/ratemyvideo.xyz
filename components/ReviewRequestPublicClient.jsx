"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ProtocolThread } from "@/components/ProtocolThread.jsx";

export function ReviewRequestPublicClient({ requestId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/review-requests/${requestId}/public`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(j.error || "Not found");
        return;
      }
      setData(j);
    })();
  }, [requestId]);

  if (error) return <p className="muted">{error}</p>;
  if (!data) return <p className="muted">Loading review request…</p>;

  return (
    <div>
      <p>
        <Link href="/">← Home</Link> · <Link href="/demo">Protocol demo</Link>
      </p>
      <h1>{data.request.title || "Review request"}</h1>
      {data.request.brief ? <p>{data.request.brief}</p> : null}
      {data.bounty ? (
        <p className="muted">
          Bounty: {(data.bounty.amount_cents / 100).toFixed(2)} {data.bounty.currency || "USD"} · status {data.bounty.status}
        </p>
      ) : null}
      <section className="panel" style={{ marginTop: 16 }}>
        <h2>Comment Protocol thread</h2>
        <ProtocolThread requestId={requestId} reviews={data.reviews} allowInteract />
      </section>
      <section className="panel" style={{ marginTop: 16 }}>
        <h2>Structured reviews ({data.reviews.length})</h2>
        {data.reviews.length === 0 ? (
          <p className="muted">No scored reviews yet.</p>
        ) : (
          <ul>
            {data.reviews.map((r) => (
              <li key={r.id} style={{ marginBottom: 12 }}>
                <div className="muted">
                  {r.commitmentStatus ? `On-chain: ${r.commitmentStatus}` : "On-chain: pending sync"}
                </div>
                <div>{r.body}</div>
                {r.scores ? (
                  <pre style={{ fontSize: "0.8rem" }}>{JSON.stringify(r.scores, null, 2)}</pre>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
