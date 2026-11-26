"use client";

import { useEffect, useState } from "react";
import { useWallets } from "@privy-io/react-auth";
import {
  DEFAULT_CHAIN_CONFIG,
  decodeUint256Hex,
  encodeAvailableAllotmentCall,
  encodeWithdrawAllCall,
  isValidEvmAddress,
} from "@/lib/revenue/splitter";

function formatUsdc(microsBigInt) {
  const num = Number(microsBigInt || 0n) / 1_000_000;
  return `${num.toFixed(2)} USDC`;
}

export function SplitterClaimPanel({ flash }) {
  const { wallets: evmWallets } = useWallets();
  const privyEvmWallet = evmWallets[0] || null;

  const [destinationType, setDestinationType] = useState("splitter");
  const [address, setAddress] = useState("");
  const [chainId, setChainId] = useState(84532);
  const [tokenAddress, setTokenAddress] = useState(DEFAULT_CHAIN_CONFIG[84532].usdcAddress);
  const [connectedAddress, setConnectedAddress] = useState("");
  const [availableMicros, setAvailableMicros] = useState(null);
  const [txHash, setTxHash] = useState("");
  const [busy, setBusy] = useState(false);

  const activeWalletAddress = connectedAddress || privyEvmWallet?.address || "";

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/payout-destinations", {
          credentials: "include",
          signal: ac.signal,
        });
        if (!res.ok) return;
        const json = await res.json();
        if (ac.signal.aborted || !json?.destination) return;
        const d = json.destination;
        setDestinationType(d.destinationType || "splitter");
        setAddress(d.address || "");
        const nextChain = Number(d.chainId || 84532);
        setChainId(nextChain);
        setTokenAddress(d.tokenAddress || DEFAULT_CHAIN_CONFIG[nextChain]?.usdcAddress || "");
      } catch {
        // ignore abort
      }
    })();
    return () => ac.abort();
  }, []);

  async function saveDestination(e) {
    e.preventDefault();
    if (!isValidEvmAddress(address)) {
      flash?.("error", "Enter a valid non-zero EVM address (0x…).");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/payout-destinations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          destinationType,
          address: address.trim(),
          chainId: Number(chainId),
          tokenAddress: tokenAddress.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        flash?.("error", json?.error || "Could not save USDC payout destination.");
      } else {
        flash?.(
          "ok",
          json.syncedToPayouts
            ? "Saved USDC payout destination and synced with ecosystem payouts."
            : "Saved USDC payout destination.",
        );
      }
    } catch (err) {
      flash?.("error", err?.message || "Failed to save payout destination.");
    } finally {
      setBusy(false);
    }
  }

  async function connectBrowserWallet() {
    if (typeof window === "undefined" || !window.ethereum) {
      flash?.("error", "No injected EVM wallet found — use your Privy embedded wallet or install MetaMask/Rabby.");
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      if (accounts?.[0]) {
        setConnectedAddress(accounts[0]);
        flash?.("ok", `Connected EVM wallet ${accounts[0].slice(0, 6)}…${accounts[0].slice(-4)}`);
      }
    } catch (err) {
      flash?.("error", err?.message || "Wallet connection cancelled.");
    }
  }

  async function checkClaimable() {
    if (!isValidEvmAddress(address) || !isValidEvmAddress(activeWalletAddress)) {
      flash?.("error", "Enter a valid splitter contract address and connect an EVM wallet first.");
      return;
    }
    setBusy(true);
    try {
      const cfg = DEFAULT_CHAIN_CONFIG[Number(chainId)] || DEFAULT_CHAIN_CONFIG[84532];
      const data = encodeAvailableAllotmentCall(activeWalletAddress, tokenAddress || cfg.usdcAddress);
      const rpcRes = await fetch(cfg.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: address.trim(), data }, "latest"],
        }),
      });
      const rpcJson = await rpcRes.json();
      if (rpcJson?.error) {
        flash?.("error", `RPC error: ${rpcJson.error.message}`);
      } else {
        const amt = decodeUint256Hex(rpcJson?.result);
        setAvailableMicros(amt);
        flash?.("ok", `On-chain claimable USDC allotment: ${formatUsdc(amt)}`);
      }
    } catch (err) {
      flash?.("error", err?.message || "Failed to query splitter balance.");
    } finally {
      setBusy(false);
    }
  }

  async function withdrawOnChain() {
    if (!isValidEvmAddress(address) || !isValidEvmAddress(activeWalletAddress)) {
      flash?.("error", "Valid splitter address and connected EVM wallet required.");
      return;
    }
    setBusy(true);
    setTxHash("");
    try {
      const cfg = DEFAULT_CHAIN_CONFIG[Number(chainId)] || DEFAULT_CHAIN_CONFIG[84532];
      const data = encodeWithdrawAllCall(activeWalletAddress, tokenAddress || cfg.usdcAddress);
      let provider = null;
      if (privyEvmWallet && activeWalletAddress === privyEvmWallet.address && privyEvmWallet.getEthereumProvider) {
        await privyEvmWallet.switchChain?.(Number(chainId)).catch(() => {});
        provider = await privyEvmWallet.getEthereumProvider();
      } else if (typeof window !== "undefined" && window.ethereum) {
        provider = window.ethereum;
      }
      if (!provider) {
        throw new Error("Connect an EVM wallet (Privy or browser wallet) to withdraw USDC.");
      }
      const hash = await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: activeWalletAddress, to: address.trim(), data }],
      });
      setTxHash(String(hash || ""));
      flash?.("ok", `USDC withdrawal submitted (${String(hash || "").slice(0, 10)}…)`);
    } catch (err) {
      flash?.("error", err?.message || "Withdrawal transaction cancelled or failed.");
    } finally {
      setBusy(false);
    }
  }

  const chainCfg = DEFAULT_CHAIN_CONFIG[Number(chainId)] || DEFAULT_CHAIN_CONFIG[84532];

  return (
    <section className="panel" style={{ marginBottom: 0 }}>
      <h2>USDC Revenue &amp; MultiSplitter Claim (Base)</h2>
      <p className="muted">
        Route creator Panorama ad settlements to a solo Base wallet or a deployed{" "}
        <code>StreamyAdminSplitter</code> contract for automatic collaborator USDC splits.
      </p>

      <form onSubmit={saveDestination}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="split-type">Destination type</label>
            <select
              id="split-type"
              value={destinationType}
              onChange={(e) => setDestinationType(e.target.value)}
            >
              <option value="splitter">Collaborator MultiSplitter (StreamyAdminSplitter)</option>
              <option value="wallet">Solo EVM Wallet (EOA / Safe / Privy)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="split-chain">Network</label>
            <select
              id="split-chain"
              value={chainId}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setChainId(nextId);
                setTokenAddress(DEFAULT_CHAIN_CONFIG[nextId]?.usdcAddress || "");
              }}
            >
              <option value={84532}>Base Sepolia (Testnet · 84532)</option>
              <option value={8453}>Base Mainnet (8453)</option>
            </select>
          </div>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="split-addr">
              {destinationType === "splitter" ? "Splitter contract address" : "Recipient EVM wallet"}
            </label>
            <input
              id="split-addr"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="0x…"
            />
          </div>
          <div className="field">
            <label htmlFor="split-token">USDC token address</label>
            <input
              id="split-token"
              value={tokenAddress}
              onChange={(e) => setTokenAddress(e.target.value)}
              placeholder="0x…"
            />
          </div>
        </div>

        <div className="cta-row">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save USDC destination"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={connectBrowserWallet}>
            {activeWalletAddress
              ? `EVM wallet: ${activeWalletAddress.slice(0, 6)}…${activeWalletAddress.slice(-4)}`
              : "Connect EVM wallet"}
          </button>
        </div>
      </form>

      {destinationType === "splitter" ? (
        <div className="cta-row" style={{ marginTop: "0.85rem" }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={checkClaimable}>
            Check claimable USDC
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={withdrawOnChain}>
            Withdraw available USDC
          </button>
          {availableMicros !== null ? (
            <span className="badge badge--ok">Claimable: {formatUsdc(availableMicros)}</span>
          ) : null}
          {txHash ? (
            <a
              className="btn btn-sm btn-secondary"
              href={`${chainCfg.explorerBaseUrl}/tx/${encodeURIComponent(txHash)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              View tx
            </a>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
