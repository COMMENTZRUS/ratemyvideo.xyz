"use client";

import { useCallback, useEffect, useState } from "react";
import { usePrivy } from "@privy-io/react-auth";
import { useSendTransaction, useSolanaWallets } from "@privy-io/react-auth/solana";
import { Connection, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";

export function SolanaFundButton({ requestId, onFunded, flash }) {
  const { authenticated } = usePrivy();
  const { sendTransaction } = useSendTransaction();
  const { wallets } = useSolanaWallets();
  const [loading, setLoading] = useState(false);
  const [escrow, setEscrow] = useState(null);

  useEffect(() => {
    if (!requestId || !authenticated) return;
    (async () => {
      const res = await fetch(`/api/solana/escrow-info?requestId=${encodeURIComponent(requestId)}`, {
        credentials: "include",
      });
      if (res.ok) setEscrow(await res.json());
    })();
  }, [requestId, authenticated]);

  const fund = useCallback(async () => {
    if (!requestId || !escrow?.configured) {
      flash?.("error", "Solana escrow not configured");
      return;
    }
    const wallet = wallets[0];
    if (!wallet?.address) {
      flash?.("error", "Connect a Privy Solana wallet first");
      return;
    }
    setLoading(true);
    flash?.("", "");
    try {
      const conn = new Connection(escrow.rpcUrl, "confirmed");
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: new PublicKey(wallet.address),
          toPubkey: new PublicKey(escrow.treasuryAddress),
          lamports: escrow.lamports,
        }),
      );
      const { signature } = await sendTransaction({ transaction: tx, connection: conn, address: wallet.address });
      const res = await fetch(`/api/review-requests/${requestId}/bounty/fund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ txRef: signature, fromWallet: wallet.address }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || "Fund verification failed");
      flash?.("ok", `Escrow funded on-chain (${signature.slice(0, 8)}…)`);
      onFunded?.(j);
    } catch (e) {
      flash?.("error", e?.message || "Funding failed");
    } finally {
      setLoading(false);
    }
  }, [requestId, escrow, wallets, sendTransaction, flash, onFunded]);

  if (!escrow?.configured) {
    return <p className="muted">Set SOLANA_ESCROW_TREASURY on server to enable on-chain funding.</p>;
  }

  return (
    <div>
      <p className="muted" style={{ fontSize: "0.85rem" }}>
        Send {escrow.lamports} lamports (~{(escrow.lamports / 1e9).toFixed(6)} SOL) to treasury via Privy wallet.
      </p>
      <button type="button" className="btn btn-primary" disabled={loading || !authenticated} onClick={fund}>
        {loading ? "Confirming…" : "Fund escrow with Privy Solana wallet"}
      </button>
    </div>
  );
}
