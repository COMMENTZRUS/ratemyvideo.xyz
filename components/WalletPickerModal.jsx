"use client";

import { useEffect, useMemo, useRef } from "react";
import styles from "./WalletPickerModal.module.css";

function shortAddr(addr) {
  const s = String(addr || "").trim();
  if (s.length <= 12) return s;
  return `${s.slice(0, 5)}…${s.slice(-4)}`;
}

export function detectSolanaProvider(kind) {
  if (typeof window === "undefined") return null;
  if (kind === "phantom") {
    if (window.phantom?.solana?.isPhantom) return window.phantom.solana;
    if (window.solana?.isPhantom) return window.solana;
    return null;
  }
  if (kind === "backpack") {
    return window.backpack?.solana || window.xnft?.solana || null;
  }
  if (kind === "solflare") {
    return window.solflare || null;
  }
  return null;
}

export function WalletPickerModal({
  open,
  onClose,
  onSelectWallet,
  chainFamily = "solana",
  railLabel = "Solana USDC",
  networkLabel = "Solana Mainnet",
  amountDollars = "25.00",
  privySolAddress = "",
  privyEvmAddress = "",
  busy = false,
}) {
  const closeBtnRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const raf = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });
    return () => {
      window.cancelAnimationFrame(raf);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && typeof prev.focus === "function" && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return undefined;
    function onKey(e) {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose?.();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  const detected = useMemo(() => {
    if (!open || typeof window === "undefined") {
      return {
        phantom: false,
        backpack: false,
        solflare: false,
        ethereum: false,
        evmLabel: "Browser EVM Wallet",
      };
    }
    const eth = window.ethereum;
    const evmLabel = eth?.isMetaMask
      ? "MetaMask"
      : eth?.isRabby
        ? "Rabby Wallet"
        : eth?.isCoinbaseWallet
          ? "Coinbase Wallet"
          : "Browser EVM Wallet";
    return {
      phantom: Boolean(detectSolanaProvider("phantom")),
      backpack: Boolean(detectSolanaProvider("backpack")),
      solflare: Boolean(detectSolanaProvider("solflare")),
      ethereum: Boolean(eth),
      evmLabel,
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="wallet-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose?.();
      }}
    >
      <div className={styles.modal}>
        <div className={styles.head}>
          <div>
            <h2 id="wallet-picker-title" className={styles.title}>
              Choose Wallet to Fund Pool
            </h2>
            <p className={styles.sub}>
              Pick the wallet holding your USDC. Your video publishes right after the deposit confirms.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className={styles.closeBtn}
            onClick={() => onClose?.()}
            disabled={busy}
            aria-label="Close wallet picker"
          >
            ×
          </button>
        </div>

        <div className={styles.summaryStrip}>
          <span className={styles.amount}>${amountDollars} USDC</span>
          <span className={styles.netBadge}>
            {railLabel} · {networkLabel}
          </span>
        </div>

        <div className={styles.list}>
          {chainFamily === "solana" ? (
            <>
              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy}
                onClick={() => {
                  if (!detected.phantom && typeof window !== "undefined") {
                    window.open("https://phantom.app/", "_blank", "noopener,noreferrer");
                    return;
                  }
                  onSelectWallet?.("phantom");
                }}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">👻</span>
                  <span>
                    <span className={styles.walletName}>Phantom</span>
                    <span className={styles.walletHint}>
                      {detected.phantom ? "Connect & approve USDC transfer in Phantom" : "Browser extension not detected"}
                    </span>
                  </span>
                </span>
                <span className={detected.phantom ? styles.tagDetected : styles.tagMuted}>
                  {detected.phantom ? "Detected" : "Install ↗"}
                </span>
              </button>

              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy}
                onClick={() => {
                  if (!detected.backpack && typeof window !== "undefined") {
                    window.open("https://backpack.app/", "_blank", "noopener,noreferrer");
                    return;
                  }
                  onSelectWallet?.("backpack");
                }}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">🎒</span>
                  <span>
                    <span className={styles.walletName}>Backpack</span>
                    <span className={styles.walletHint}>
                      {detected.backpack ? "Approve USDC transfer in Backpack" : "Browser extension not detected"}
                    </span>
                  </span>
                </span>
                <span className={detected.backpack ? styles.tagDetected : styles.tagMuted}>
                  {detected.backpack ? "Detected" : "Install ↗"}
                </span>
              </button>

              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy}
                onClick={() => {
                  if (!detected.solflare && typeof window !== "undefined") {
                    window.open("https://solflare.com/", "_blank", "noopener,noreferrer");
                    return;
                  }
                  onSelectWallet?.("solflare");
                }}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">☀️</span>
                  <span>
                    <span className={styles.walletName}>Solflare</span>
                    <span className={styles.walletHint}>
                      {detected.solflare ? "Approve USDC transfer in Solflare" : "Browser extension not detected"}
                    </span>
                  </span>
                </span>
                <span className={detected.solflare ? styles.tagDetected : styles.tagMuted}>
                  {detected.solflare ? "Detected" : "Install ↗"}
                </span>
              </button>

              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy || !privySolAddress}
                onClick={() => onSelectWallet?.("privy_sol")}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">🔐</span>
                  <span>
                    <span className={styles.walletName}>Privy Built-in Solana Wallet</span>
                    <span className={styles.walletHint}>
                      {privySolAddress
                        ? `${shortAddr(privySolAddress)} · Must hold USDC + small SOL for gas`
                        : "Sign in with email/Google first to use embedded wallet"}
                    </span>
                  </span>
                </span>
                <span className={styles.tagMuted}>Built-in</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy}
                onClick={() => {
                  if (!detected.ethereum && typeof window !== "undefined") {
                    window.open("https://metamask.io/", "_blank", "noopener,noreferrer");
                    return;
                  }
                  onSelectWallet?.("metamask");
                }}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">🦊</span>
                  <span>
                    <span className={styles.walletName}>{detected.evmLabel}</span>
                    <span className={styles.walletHint}>
                      {detected.ethereum
                        ? `Connect & approve ${railLabel} transfer`
                        : "Browser extension not detected"}
                    </span>
                  </span>
                </span>
                <span className={detected.ethereum ? styles.tagDetected : styles.tagMuted}>
                  {detected.ethereum ? "Detected" : "Install ↗"}
                </span>
              </button>

              <button
                type="button"
                className={styles.walletBtn}
                disabled={busy || !privyEvmAddress}
                onClick={() => onSelectWallet?.("privy_evm")}
              >
                <span className={styles.walletLeft}>
                  <span className={styles.walletIcon} aria-hidden="true">🔐</span>
                  <span>
                    <span className={styles.walletName}>Privy Built-in EVM Wallet</span>
                    <span className={styles.walletHint}>
                      {privyEvmAddress
                        ? `${shortAddr(privyEvmAddress)} · Must hold USDC + gas`
                        : "Sign in first to use embedded wallet"}
                    </span>
                  </span>
                </span>
                <span className={styles.tagMuted}>Built-in</span>
              </button>
            </>
          )}
        </div>

        <p className={styles.footerNote}>
          No KYC required · Funds deposit into RateMyVideo&apos;s{" "}
          {chainFamily === "solana"
            ? "Solana USDC escrow treasury (96.5% net to top commenters, 3.5% platform fee)"
            : `${railLabel} escrow treasury (96.5% net to top commenters, 3.5% platform fee)`}
          .
        </p>
      </div>
    </div>
  );
}
