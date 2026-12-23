"use client";

import { useCallback, useEffect, useState } from "react";
import { useWallets as useSolanaWallets } from "@privy-io/react-auth/solana";
import { SplitterClaimPanel } from "@/components/SplitterClaimPanel";
import { DirectMessagesPanel } from "@/components/DirectMessagesPanel";

function isSafeHttp(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url.trim());
}

export function PlatformPanel({ reviewerProfile, onRefresh, flash }) {
  const { wallets } = useSolanaWallets();
  const connectedSolana = wallets[0]?.address || "";

  const [bio, setBio] = useState(reviewerProfile?.bio || "");
  const [specialties, setSpecialties] = useState(reviewerProfile?.specialties || "");
  const [kycStatus, setKycStatus] = useState("not_started");
  const [kycUrl, setKycUrl] = useState("");
  const [payoutHandle, setPayoutHandle] = useState("");
  const [payoutAccounts, setPayoutAccounts] = useState([]);
  const [ledger, setLedger] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    setBio(reviewerProfile?.bio || "");
    setSpecialties(reviewerProfile?.specialties || "");
  }, [reviewerProfile?.bio, reviewerProfile?.specialties]);

  const loadSettlementData = useCallback(async (signal) => {
    setLoadingData(true);
    try {
      const [kRes, aRes, lRes] = await Promise.all([
        fetch("/api/kyc/status", { credentials: "include", signal }),
        fetch("/api/payout-accounts", { credentials: "include", signal }),
        fetch("/api/wallet-ledger", { credentials: "include", signal }),
      ]);
      if (signal?.aborted) return;
      if (kRes.ok) {
        const kj = await kRes.json();
        setKycStatus(kj.kyc?.status || "not_started");
        setKycUrl(kj.kyc?.details?.providerUrl || "");
      }
      if (aRes.ok) {
        const aj = await aRes.json();
        setPayoutAccounts(aj.accounts || []);
      }
      if (lRes.ok) {
        const lj = await lRes.json();
        setLedger(lj.entries || []);
      }
    } catch {
      // ignore abort/network
    } finally {
      if (!signal?.aborted) setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void loadSettlementData(ac.signal);
    return () => ac.abort();
  }, [loadSettlementData]);

  async function saveProfile(e) {
    e.preventDefault();
    setBusy("profile");
    try {
      const res = await fetch("/api/reviewer-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ bio, specialties }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash("error", j.error || "Could not save reviewer profile.");
      } else {
        flash("ok", "Reviewer profile saved.");
        await onRefresh?.();
      }
    } catch (err) {
      flash("error", err?.message || "Could not save profile.");
    } finally {
      setBusy("");
    }
  }

  async function startKyc() {
    setBusy("kyc");
    try {
      const res = await fetch("/api/kyc/start", {
        method: "POST",
        credentials: "include",
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash("error", j.error || "Could not start KYC.");
      } else {
        setKycStatus(j.status || "pending");
        setKycUrl(j.providerUrl || "");
        flash("ok", `KYC status updated: ${j.status}`);
      }
    } catch (err) {
      flash("error", err?.message || "Could not start KYC.");
    } finally {
      setBusy("");
    }
  }

  async function savePayoutAccount(e) {
    e.preventDefault();
    const clean = payoutHandle.trim();
    if (!clean) {
      flash("error", "Enter a Solana wallet address.");
      return;
    }
    setBusy("payout");
    try {
      const res = await fetch("/api/payout-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ rail: "solana_privy", handle: clean, isDefault: true }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        flash("error", j.error || "Could not save payout wallet.");
      } else {
        setPayoutHandle("");
        flash("ok", "Default Solana payout wallet saved.");
        await loadSettlementData();
      }
    } catch (err) {
      flash("error", err?.message || "Could not save payout wallet.");
    } finally {
      setBusy("");
    }
  }

  const kycBadgeClass =
    kycStatus === "approved"
      ? "badge badge--ok"
      : kycStatus === "pending"
        ? "badge badge--warn"
        : "badge badge--muted";

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <section className="panel" style={{ marginBottom: 0 }}>
        <h2>Reviewer profile</h2>
        <p className="muted">
          Reviews completed: <strong>{reviewerProfile?.reviews_completed ?? 0}</strong> · Credibility:{" "}
          <strong>{Number(reviewerProfile?.credibility_score ?? 0).toFixed(1)}</strong>
        </p>
        <form onSubmit={saveProfile}>
          <div className="field">
            <label htmlFor="prof-specialties">Specialties (comma-separated)</label>
            <input
              id="prof-specialties"
              value={specialties}
              onChange={(e) => setSpecialties(e.target.value)}
              placeholder="e.g. Paid social ads, YouTube hooks, SaaS demos"
            />
          </div>
          <div className="field">
            <label htmlFor="prof-bio">Bio</label>
            <textarea
              id="prof-bio"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Share your editing, marketing, or audience background…"
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={busy === "profile"}>
            {busy === "profile" ? "Saving…" : "Save profile"}
          </button>
        </form>
      </section>

      <DirectMessagesPanel flash={flash} />

      <section className="panel" style={{ marginBottom: 0 }}>
        <div className="item-card__head">
          <h2 style={{ margin: 0 }}>KYC &amp; Bounty Eligibility</h2>
          <span className={kycBadgeClass}>{kycStatus}</span>
        </div>
        <p className="muted">
          Optional identity verification for higher payout tiers. No KYC is required to fund or settle USDC bounties with your wallet.
        </p>
        <div className="cta-row">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy === "kyc" || kycStatus === "approved"}
            onClick={startKyc}
          >
            {busy === "kyc"
              ? "Starting…"
              : kycStatus === "approved"
                ? "KYC verified"
                : "Start KYC verification"}
          </button>
          {kycStatus !== "approved" && isSafeHttp(kycUrl) ? (
            <a className="btn btn-secondary btn-sm" href={kycUrl} target="_blank" rel="noopener noreferrer">
              Open verification link
            </a>
          ) : null}
        </div>
      </section>

      <section className="panel" style={{ marginBottom: 0 }}>
        <h2>Solana payout wallet</h2>
        <p className="muted">
          Set the Solana address where you want to receive bounty payouts when your reviews rank in the top tier.
        </p>
        <form onSubmit={savePayoutAccount}>
          <div className="field">
            <label htmlFor="payout-wallet">Solana public key</label>
            <input
              id="payout-wallet"
              value={payoutHandle}
              onChange={(e) => setPayoutHandle(e.target.value)}
              placeholder="Enter base58 Solana wallet address"
            />
          </div>
          <div className="cta-row">
            <button type="submit" className="btn btn-primary" disabled={busy === "payout"}>
              {busy === "payout" ? "Saving…" : "Save default wallet"}
            </button>
            {connectedSolana ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setPayoutHandle(connectedSolana)}
              >
                Use connected Privy wallet ({connectedSolana.slice(0, 6)}…)
              </button>
            ) : null}
          </div>
        </form>

        {payoutAccounts.length > 0 ? (
          <div style={{ marginTop: "0.85rem" }}>
            <h3 style={{ fontSize: "0.9rem" }}>Saved payout wallets</h3>
            <ul>
              {payoutAccounts.map((a) => (
                <li key={a.id}>
                  <code>{a.handle}</code>{" "}
                  {a.is_default ? <span className="badge badge--ok">default</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : !loadingData ? (
          <p className="muted" style={{ marginTop: "0.65rem" }}>
            No payout wallet saved yet.
          </p>
        ) : null}
      </section>

      <SplitterClaimPanel flash={flash} />

      <section className="panel" style={{ marginBottom: 0 }}>
        <div className="item-card__head">
          <h2 style={{ margin: 0 }}>Wallet ledger</h2>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            disabled={loadingData}
            onClick={() => loadSettlementData()}
          >
            {loadingData ? "Refreshing…" : "Refresh"}
          </button>
        </div>
        {ledger.length === 0 ? (
          <p className="muted">No bounty deposits or payouts recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Direction</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((row) => (
                  <tr key={row.id}>
                    <td>{row.ref_type}</td>
                    <td>
                      <span className={row.direction === "credit" ? "badge badge--ok" : "badge"}>
                        {row.direction}
                      </span>
                    </td>
                    <td>${(Number(row.amount_cents || 0) / 100).toFixed(2)}</td>
                    <td>{row.status}</td>
                    <td className="muted">
                      {row.created_at ? new Date(row.created_at).toLocaleDateString() : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
