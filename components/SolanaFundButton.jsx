"use client";

import { useCallback, useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { useSendTransaction, useSolanaWallets } from "@privy-io/react-auth/solana";
import { Connection, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";

function formatSol(lamports) {
  const sol = Number(lamports || 0) / 1e9;
  if (sol === 0) return "0 SOL";
  if (sol < 0.0001) return `${lamports} lamports`;
  return `${sol.toFixed(6)} SOL`;
}

export function SolanaFundButton({ requestId, refreshKey = 0, onFunded, flash }) {
  const { authenticated } = usePrivy();
  const { sendTransaction } = useSendTransaction();
  const { wallets, ready: walletsReady } = useSolanaWallets();
  const [loading, setLoading] = useState(false);
  const [fetchingInfo, setFetchingInfo] = useState(false);
  const [escrow, setEscrow] = useState(null);
  const [infoError, setInfoError] = useState("");
  const [pendingTx, setPendingTx] = useState(null); // { signature, fromWallet } for safe retry without double-paying

  useEffect(() => {
    setEscrow(null);
    setInfoError("");
    setPendingTx(null);
    if (!requestId || !authenticated) return;

    const ac = new AbortController();
    setFetchingInfo(true);
    (async () => {
      try {
        const res = await fetch(`/api/solana/escrow-info?requestId=${encodeURIComponent(requestId)}`, {
          credentials: "include",
          signal: ac.signal,
        });
        const j = await res.json().catch(() => ({}));
        if (ac.signal.aborted) return;
        if (!res.ok) {
          setEscrow(j?.hasBounty ? j : null);
          setInfoError(j.error || "Could not load escrow details.");
        } else {
          setEscrow(j);
          setInfoError("");
        }
      } catch (e) {
        if (!ac.signal.aborted) {
          setInfoError(e?.message || "Network error checking escrow.");
        }
      } finally {
        if (!ac.signal.aborted) setFetchingInfo(false);
      }
    })();

    return () => ac.abort();
  }, [requestId, authenticated, refreshKey]);

  const verifyOnServer = useCallback(
    async ({ signature, fromWallet }) => {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/fund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ txRef: signature, fromWallet }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(j.error || "Fund verification failed");
      }
      setPendingTx(null);
      setEscrow((prev) => (prev ? { ...prev, bountyStatus: "funded" } : prev));
      flash?.("ok", `Escrow funded on-chain (${signature.slice(0, 8)}…)`);
      onFunded?.(j);
    },
    [requestId, flash, onFunded],
  );

  const retryVerify = useCallback(async () => {
    if (!pendingTx) return;
    setLoading(true);
    try {
      await verifyOnServer(pendingTx);
    } catch (e) {
      flash?.("error", e?.message || "Verification still pending — try again in a few seconds.");
    } finally {
      setLoading(false);
    }
  }, [pendingTx, verifyOnServer, flash]);

  const fund = useCallback(async () => {
    if (!requestId || !escrow?.configured) {
      flash?.("error", "Solana escrow is not available right now.");
      return;
    }
    if (!escrow.kycApproved) {
      flash?.("error", "Complete KYC approval before sending SOL to escrow.");
      return;
    }
    const wallet = wallets[0];
    if (!wallet?.address) {
      flash?.("error", "Connect a Privy Solana wallet first.");
      return;
    }
    setLoading(true);
    flash?.("", "");
    try {
      const conn = new Connection(escrow.rpcUrl, "confirmed");
      const fromPubkey = new PublicKey(wallet.address);
      const toPubkey = new PublicKey(escrow.treasuryAddress);

      const feeBufferLamports = 10_000;
      const requiredLamports = Number(escrow.lamports || 0) + feeBufferLamports;
      const senderBalance = await conn.getBalance(fromPubkey, "confirmed");
      if (senderBalance < requiredLamports) {
        const network = escrow.network || "devnet";
        const hint =
          network === "devnet"
            ? " Request devnet SOL from https://faucet.solana.com first."
            : " Top up your Solana wallet before funding escrow.";
        throw new Error(
          `Insufficient SOL on ${network}: wallet has ${formatSol(senderBalance)}, need at least ${formatSol(requiredLamports)} (escrow + fee buffer).${hint}`,
        );
      }

      const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");

      const tx = new Transaction({
        feePayer: fromPubkey,
        recentBlockhash: blockhash,
      }).add(
        SystemProgram.transfer({
          fromPubkey,
          toPubkey,
          lamports: escrow.lamports,
        }),
      );

      const { signature } = await sendTransaction({
        transaction: tx,
        connection: conn,
        address: wallet.address,
      });

      // Save signature immediately so user can retry verification without ever double-paying
      setPendingTx({ signature, fromWallet: wallet.address });
      flash?.("ok", "Transaction submitted — waiting for Solana confirmation…");

      await conn.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed");
      await verifyOnServer({ signature, fromWallet: wallet.address });
    } catch (e) {
      flash?.("error", e?.message || "Funding failed");
    } finally {
      setLoading(false);
    }
  }, [requestId, escrow, wallets, sendTransaction, flash, verifyOnServer]);

  if (!requestId) return null;
  if (fetchingInfo) return <p className="muted">Checking bounty escrow…</p>;
  if (!escrow?.hasBounty) {
    return <p className="muted">Create a bounty above to unlock on-chain Solana funding.</p>;
  }
  if (escrow.bountyStatus === "funded" || escrow.bountyStatus === "settled" || escrow.bountyStatus === "settling") {
    return (
      <p className="msg ok" style={{ marginTop: "0.4rem" }}>
        Bounty (${(Number(escrow.amountCents || 0) / 100).toFixed(2)}) status:{" "}
        <strong>{escrow.bountyStatus}</strong>
      </p>
    );
  }
  if (!escrow.configured) {
    return <p className="muted">{infoError || "On-chain Solana escrow is not enabled on this deployment."}</p>;
  }
  if (!escrow.kycApproved) {
    return (
      <p className="msg error" role="alert">
        KYC status is <strong>{escrow.kycStatus}</strong>. Complete KYC in the Payouts &amp; Profile tab before funding escrow.
      </p>
    );
  }

  return (
    <div style={{ marginTop: "0.5rem" }}>
      <p className="muted" style={{ margin: "0 0 0.45rem" }}>
        Bounty: <strong>${(Number(escrow.amountCents || 0) / 100).toFixed(2)}</strong> ·{" "}
        <strong>{formatSol(escrow.lamports)}</strong>{" "}
        <span className="badge">{escrow.network || "devnet"}</span>
      </p>
      {pendingTx ? (
        <div className="cta-row">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={retryVerify}>
            {loading ? "Verifying…" : `Verify submitted tx (${pendingTx.signature.slice(0, 8)}…)`}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-primary"
          disabled={loading || !authenticated || !walletsReady}
          onClick={fund}
        >
          {loading ? "Confirming on Solana…" : "Fund escrow with Solana wallet"}
        </button>
      )}
    </div>
  );
}
