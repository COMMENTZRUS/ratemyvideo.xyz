"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useWallets } from "@privy-io/react-auth";
import {
  useSignAndSendTransaction,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { sendPrivySolanaTransaction } from "@/lib/solana/privySolana";
import { useAuthMode } from "@/components/AuthModeContext";
import {
  browserSolanaRpcUrl,
  centsToMicroUsdc,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  encodeErc20TransferCall,
  waitForSolanaTxConfirmed,
} from "@/lib/usdc/escrowClient";

const TIP_PRESETS = [1, 5, 10, 25];

export function UsdcTipButton(props) {
  const { hasPrivy } = useAuthMode();
  if (!hasPrivy) {
    return (
      <UsdcTipButtonInner
        {...props}
        privySolWallet={null}
        privyEvmWallet={null}
        privySendSolTx={null}
      />
    );
  }
  return <UsdcTipButtonPrivy {...props} />;
}

function UsdcTipButtonPrivy(props) {
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { wallets: evmWallets } = useWallets();
  return (
    <UsdcTipButtonInner
      {...props}
      privySolWallet={solanaWallets[0] || null}
      privyEvmWallet={evmWallets[0] || null}
      privySendSolTx={signAndSendTransaction}
    />
  );
}

function UsdcTipButtonInner({
  recipientUserId,
  recipientHandle = "creator",
  videoId = "",
  reviewId = "",
  isOwn = false,
  buttonLabel = "💰 Tip USDC",
  compact = false,
  privySolWallet,
  privyEvmWallet,
  privySendSolTx,
}) {
  const [open, setOpen] = useState(false);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [tipInfo, setTipInfo] = useState(null);
  const [amountDollars, setAmountDollars] = useState(5);
  const [customAmount, setCustomAmount] = useState("");
  const [rail, setRail] = useState("solana"); // "solana" | "base" | "ethereum"
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingTip, setPendingTip] = useState(null); // { txResult, amountCents, note }
  const [status, setStatus] = useState({ type: "", text: "", explorerUrl: "" });

  const loadTipInfo = useCallback(async () => {
    if (!recipientUserId) return;
    setLoadingInfo(true);
    try {
      const qs = new URLSearchParams({ recipientUserId });
      if (videoId) qs.set("videoId", videoId);
      if (reviewId) qs.set("reviewId", reviewId);
      const res = await fetch(`/api/tips?${qs.toString()}`, { credentials: "include" });
      if (res.ok) {
        const j = await res.json();
        setTipInfo(j);
        if (!j.wallets?.solanaWallet && j.wallets?.evmWallet) {
          setRail("base");
        }
      }
    } catch {
      // ignore
    } finally {
      setLoadingInfo(false);
    }
  }, [recipientUserId, videoId, reviewId]);

  useEffect(() => {
    setTipInfo(null);
    setPendingTip(null);
  }, [recipientUserId, videoId, reviewId]);

  useEffect(() => {
    if (!open || !recipientUserId || isOwn || tipInfo) return;
    void loadTipInfo();
  }, [open, recipientUserId, isOwn, tipInfo, loadTipInfo]);

  if (!recipientUserId || isOwn) return null;

  const effectiveDollars =
    customAmount !== "" ? Number(customAmount) : Number(amountDollars);
  const amountCents =
    Number.isFinite(effectiveDollars) && effectiveDollars > 0
      ? Math.round(effectiveDollars * 100)
      : 0;

  const solDest = tipInfo?.wallets?.solanaWallet || "";
  const evmDest = tipInfo?.wallets?.evmWallet || "";
  const totalTippedCents = Number(tipInfo?.summary?.totalCents || 0);
  const hasAnyDest = Boolean(solDest || evmDest);

  async function sendSolanaUsdcTip() {
    if (!solDest) throw new Error("Recipient has not set a Solana USDC wallet yet.");
    const rpcUrl = tipInfo?.rails?.solana?.rpcUrl;
    const mint = tipInfo?.rails?.solana?.usdcMint;
    const network = tipInfo?.rails?.solana?.network || "devnet";
    if (!rpcUrl || !mint) throw new Error("Solana USDC configuration unavailable.");

    const microUsdc = centsToMicroUsdc(amountCents);
    if (microUsdc <= 0n) throw new Error("Enter a tip amount of at least $0.10 USDC.");

    let payerAddress = privySolWallet?.address || "";
    let injectedProvider = null;

    if (!payerAddress && typeof window !== "undefined") {
      injectedProvider = window.phantom?.solana || window.solana || window.backpack?.solana || null;
      if (injectedProvider?.connect) {
        const resp = await injectedProvider.connect();
        payerAddress = resp?.publicKey?.toString?.() || injectedProvider.publicKey?.toString?.() || "";
      }
    }
    if (!payerAddress) {
      throw new Error("Connect a Solana wallet (Phantom, Backpack, or Privy) to send a USDC tip.");
    }

    const conn = new Connection(browserSolanaRpcUrl(rpcUrl), "confirmed");
    const payerPk = new PublicKey(payerAddress);
    const sourceAta = deriveAssociatedTokenAddress(payerAddress, mint);
    const destAta = deriveAssociatedTokenAddress(solDest, mint);

    const tx = new Transaction();
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction({
        payer: payerAddress,
        ata: destAta,
        owner: solDest,
        mint,
      }),
    );
    tx.add(
      createSplTransferCheckedInstruction({
        sourceAta,
        mint,
        destinationAta: destAta,
        owner: payerAddress,
        amountMicroUsdc: microUsdc,
      }),
    );
    const { blockhash } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.feePayer = payerPk;

    let signature = "";
    if (privySolWallet && privySendSolTx) {
      signature = await sendPrivySolanaTransaction({
        signAndSendTransaction: privySendSolTx,
        transaction: tx,
        wallet: privySolWallet,
        network,
      });
    } else if (injectedProvider?.signAndSendTransaction) {
      const res = await injectedProvider.signAndSendTransaction(tx);
      signature = typeof res === "string" ? res : res?.signature || "";
    } else {
      throw new Error("No Solana wallet available to sign this USDC transfer.");
    }

    if (!signature) throw new Error("Transaction was not confirmed by wallet.");

    const txResult = {
      txRef: signature,
      fromWallet: payerAddress,
      toWallet: solDest,
      chainFamily: "solana",
      network,
      chainId: null,
    };
    setPendingTip({ txResult, amountCents, note: note.trim() });
    setStatus({
      type: "ok",
      text: "USDC tip submitted — waiting for Solana confirmation…",
      explorerUrl: "",
    });
    await waitForSolanaTxConfirmed(conn, signature, 25_000);
    return txResult;
  }

  async function sendEvmUsdcTip(targetRail) {
    if (!evmDest) throw new Error("Recipient has not set an Ethereum/Base USDC wallet yet.");
    const chainCfg =
      targetRail === "ethereum" ? tipInfo?.rails?.evm?.ethereum : tipInfo?.rails?.evm?.base;
    if (!chainCfg?.usdcAddress) throw new Error("EVM USDC configuration unavailable.");

    const fallbackChainId = targetRail === "ethereum" ? 1 : 8453;
    const effectiveChainId = Number(chainCfg.chainId ?? fallbackChainId);
    if (!Number.isInteger(effectiveChainId) || effectiveChainId <= 0) {
      throw new Error("Invalid EVM chain configuration.");
    }
    const hexChainId = `0x${effectiveChainId.toString(16)}`;
    const chainLabel = chainCfg.name || (effectiveChainId === 1 ? "Ethereum Mainnet" : "Base Mainnet");

    const microUsdc = centsToMicroUsdc(amountCents);
    if (microUsdc <= 0n) throw new Error("Enter a tip amount of at least $0.10 USDC.");

    let provider = null;
    let fromAddr = "";

    if (privyEvmWallet) {
      if (privyEvmWallet.switchChain) {
        try {
          await privyEvmWallet.switchChain(effectiveChainId);
        } catch (switchErr) {
          throw new Error(
            `Please switch your wallet to ${chainLabel} (chain ${effectiveChainId}) before tipping USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
          );
        }
      }
      provider = await privyEvmWallet.getEthereumProvider();
      fromAddr = privyEvmWallet.address;
      if (!privyEvmWallet.switchChain && provider?.request) {
        try {
          const currentHex = await provider.request({ method: "eth_chainId" }).catch(() => null);
          if (!currentHex || Number.parseInt(String(currentHex), 16) !== effectiveChainId) {
            await provider.request({
              method: "wallet_switchEthereumChain",
              params: [{ chainId: hexChainId }],
            });
          }
        } catch (switchErr) {
          throw new Error(
            `Please switch your wallet to ${chainLabel} (chain ${effectiveChainId}) before tipping USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
          );
        }
      }
    } else if (typeof window !== "undefined" && window.ethereum) {
      provider = window.ethereum;
      const accounts = await provider.request({ method: "eth_requestAccounts" });
      fromAddr = Array.isArray(accounts) ? accounts[0] || "" : "";
      if (fromAddr) {
        try {
          const currentHex = await provider.request({ method: "eth_chainId" }).catch(() => null);
          if (!currentHex || Number.parseInt(String(currentHex), 16) !== effectiveChainId) {
            await provider.request({
              method: "wallet_switchEthereumChain",
              params: [{ chainId: hexChainId }],
            });
          }
        } catch (switchErr) {
          throw new Error(
            `Please switch your wallet to ${chainLabel} (chain ${effectiveChainId}) before tipping USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
          );
        }
      }
    }
    if (!provider || !fromAddr) {
      throw new Error("Connect an EVM wallet (MetaMask, Rabby, or Privy) to send a USDC tip.");
    }

    const data = encodeErc20TransferCall(evmDest, microUsdc);
    const txHash = await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: fromAddr, to: chainCfg.usdcAddress, data }],
    });
    if (!txHash) throw new Error("Transaction was rejected.");

    return {
      txRef: String(txHash),
      fromWallet: fromAddr,
      toWallet: evmDest,
      chainFamily: "evm",
      network: "",
      chainId: effectiveChainId,
    };
  }

  async function verifyAndRecordTip({ txResult, amountCents: cents, note: tipNote }) {
    const res = await fetch("/api/tips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        toUserId: recipientUserId,
        videoId,
        reviewId,
        amountCents: cents,
        ...txResult,
        note: tipNote,
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(j.error || "Tip sent on-chain, but could not record receipt yet.");
    }

    setPendingTip(null);
    setNote("");
    setCustomAmount("");
    setStatus({
      type: "ok",
      text: `Tipped $${(cents / 100).toFixed(2)} USDC to ${recipientHandle}!`,
      explorerUrl: j.tip?.explorerUrl || "",
    });
    await loadTipInfo();
  }

  async function handleRetryVerifyTip() {
    if (!pendingTip) return;
    setSending(true);
    setStatus({ type: "", text: "", explorerUrl: "" });
    try {
      await verifyAndRecordTip(pendingTip);
    } catch (err) {
      setStatus({
        type: "error",
        text: err?.message || "Verification still pending — try again in a few seconds.",
        explorerUrl: "",
      });
    } finally {
      setSending(false);
    }
  }

  async function handleSendTip(e) {
    e.preventDefault();
    if (amountCents < 10) {
      setStatus({ type: "error", text: "Minimum tip is $0.10 USDC.", explorerUrl: "" });
      return;
    }
    setSending(true);
    setStatus({ type: "", text: "", explorerUrl: "" });
    try {
      const txResult =
        rail === "solana" ? await sendSolanaUsdcTip() : await sendEvmUsdcTip(rail);
      const pending = { txResult, amountCents, note: note.trim() };
      setPendingTip(pending);
      await verifyAndRecordTip(pending);
    } catch (err) {
      setStatus({
        type: "error",
        text: err?.message || "Could not send USDC tip.",
        explorerUrl: "",
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <div style={{ display: "inline-block", position: "relative" }}>
      <button
        type="button"
        className={compact ? "btn btn-sm btn-secondary" : "btn btn-sm btn-secondary"}
        onClick={() => {
          setOpen((v) => !v);
          setStatus({ type: "", text: "", explorerUrl: "" });
        }}
        title={`Send a direct USDC tip to ${recipientHandle}`}
      >
        {buttonLabel}
        {totalTippedCents > 0 ? ` · $${(totalTippedCents / 100).toFixed(2)}` : ""}
      </button>

      {open ? (
        <div
          className="summary-box"
          style={{
            marginTop: "0.55rem",
            width: "min(280px, calc(100vw - 2rem))",
            minWidth: "min(280px, calc(100vw - 2rem))",
            maxWidth: "min(280px, calc(100vw - 2rem))",
            background: "rgba(255,255,255,0.97)",
            border: "1px solid rgba(14,132,204,0.28)",
            borderRadius: 12,
            padding: "0.85rem",
            boxShadow: "0 12px 28px rgba(10, 58, 102, 0.14)",
          }}
        >
          <div className="item-card__head" style={{ marginBottom: "0.5rem" }}>
            <strong style={{ fontSize: "0.88rem" }}>
              💰 Tip {recipientHandle} (USDC)
            </strong>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setOpen(false)}
              aria-label="Close tip dialog"
            >
              ×
            </button>
          </div>

          {loadingInfo && !tipInfo ? (
            <p className="muted" style={{ fontSize: "0.82rem", margin: 0 }}>
              Checking recipient USDC wallet…
            </p>
          ) : !hasAnyDest ? (
            <div style={{ fontSize: "0.82rem" }}>
              <p className="muted" style={{ margin: "0 0 0.5rem" }}>
                {recipientHandle} hasn&apos;t linked a direct Solana or EVM USDC payout wallet yet.
                You can also tip comments directly inside the <strong>Comment Protocol</strong> embed below!
              </p>
              <Link href="/dashboard" className="btn btn-sm btn-secondary">
                Set up your own payout wallet →
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSendTip} style={{ display: "grid", gap: "0.55rem" }}>
              <div className="cta-row">
                {TIP_PRESETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={
                      customAmount === "" && amountDollars === amt
                        ? "btn btn-sm btn-primary"
                        : "btn btn-sm btn-secondary"
                    }
                    onClick={() => {
                      setCustomAmount("");
                      setAmountDollars(amt);
                    }}
                  >
                    ${amt}
                  </button>
                ))}
                <input
                  type="number"
                  inputMode="decimal"
                  min="0.10"
                  step="0.5"
                  placeholder="Custom $"
                  aria-label="Custom USDC tip amount"
                  value={customAmount}
                  onChange={(e) => setCustomAmount(e.target.value)}
                  style={{ width: 92, padding: "0.3rem 0.45rem", fontSize: "0.82rem" }}
                />
              </div>

              <div className="cta-row">
                {solDest ? (
                  <button
                    type="button"
                    className={rail === "solana" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                    onClick={() => setRail("solana")}
                  >
                    Solana USDC
                  </button>
                ) : null}
                {evmDest ? (
                  <>
                    <button
                      type="button"
                      className={rail === "base" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                      onClick={() => setRail("base")}
                    >
                      Base USDC
                    </button>
                    <button
                      type="button"
                      className={rail === "ethereum" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
                      onClick={() => setRail("ethereum")}
                    >
                      Ethereum USDC
                    </button>
                  </>
                ) : null}
              </div>

              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional thank-you note…"
                maxLength={200}
                style={{ fontSize: "0.82rem", padding: "0.4rem 0.55rem" }}
              />

              {pendingTip ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={sending}
                  onClick={handleRetryVerifyTip}
                >
                  {sending
                    ? "Verifying receipt…"
                    : `Retry Verify Receipt (${String(pendingTip.txResult?.txRef || "").slice(0, 8)}…)`}
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={sending || amountCents < 10}
                >
                  {sending
                    ? "Sending USDC…"
                    : `Send $${(amountCents / 100).toFixed(2)} USDC Tip`}
                </button>
              )}

              {status.text ? (
                <p
                  className={status.type === "error" ? "msg error" : "msg ok"}
                  role={status.type === "error" ? "alert" : "status"}
                  style={{ margin: 0, fontSize: "0.8rem" }}
                >
                  {status.text}{" "}
                  {status.explorerUrl ? (
                    <a href={status.explorerUrl} target="_blank" rel="noopener noreferrer">
                      View receipt ↗
                    </a>
                  ) : null}
                </p>
              ) : null}
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
