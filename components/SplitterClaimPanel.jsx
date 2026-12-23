"use client";

import { useEffect, useState } from "react";
import { useWallets } from "@privy-io/react-auth";
import { useWallets as useSolanaWallets } from "@privy-io/react-auth/solana";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  decodeUint256Hex,
  encodeAvailableAllotmentCall,
  encodeWithdrawAllCall,
  isValidAddressForFamily,
  isValidEvmAddress,
  isValidSolanaAddress,
} from "@/lib/revenue/splitter";

function formatUsdc(microsBigInt) {
  const num = Number(microsBigInt || 0n) / 1_000_000;
  return `${num.toFixed(2)} USDC`;
}

export function SplitterClaimPanel({ flash }) {
  const { wallets: evmWallets } = useWallets();
  const { wallets: solanaWallets } = useSolanaWallets();
  const privyEvmWallet = evmWallets[0] || null;
  const privySolanaWallet = solanaWallets[0] || null;

  const [chainFamily, setChainFamily] = useState("solana");
  const [solanaNetwork, setSolanaNetwork] = useState("devnet");
  const [evmChainId, setEvmChainId] = useState(84532);
  const [destinationType, setDestinationType] = useState("splitter");
  const [address, setAddress] = useState("");
  const [tokenAddress, setTokenAddress] = useState(SOLANA_NETWORK_CONFIG.devnet.usdcMint);
  const [connectedSolana, setConnectedSolana] = useState("");
  const [connectedEvm, setConnectedEvm] = useState("");
  const [availableMicros, setAvailableMicros] = useState(null);
  const [txHash, setTxHash] = useState("");
  const [busy, setBusy] = useState(false);

  const activeWalletAddress =
    chainFamily === "solana"
      ? connectedSolana || privySolanaWallet?.address || ""
      : connectedEvm || privyEvmWallet?.address || "";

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
        const fam = d.chainFamily === "evm" ? "evm" : "solana";
        setChainFamily(fam);
        setDestinationType(d.destinationType || "splitter");
        setAddress(d.address || "");
        if (fam === "solana") {
          const net = d.network === "mainnet-beta" ? "mainnet-beta" : "devnet";
          setSolanaNetwork(net);
          setTokenAddress(d.tokenAddress || SOLANA_NETWORK_CONFIG[net].usdcMint);
        } else {
          const nextChain = Number(d.chainId || 84532);
          setEvmChainId(nextChain);
          setTokenAddress(d.tokenAddress || EVM_CHAIN_CONFIG[nextChain]?.usdcAddress || "");
        }
      } catch {
        // ignore abort
      }
    })();
    return () => ac.abort();
  }, []);

  function handleChainFamilyChange(nextFamily) {
    setChainFamily(nextFamily);
    setAvailableMicros(null);
    setTxHash("");
    if (nextFamily === "solana") {
      setTokenAddress(SOLANA_NETWORK_CONFIG[solanaNetwork].usdcMint);
    } else {
      setTokenAddress(EVM_CHAIN_CONFIG[evmChainId]?.usdcAddress || "");
    }
  }

  async function saveDestination(e) {
    e.preventDefault();
    if (!isValidAddressForFamily(chainFamily, address)) {
      flash?.(
        "error",
        chainFamily === "solana"
          ? "Enter a valid Solana base58 public key."
          : "Enter a valid non-zero EVM address (0x…).",
      );
      return;
    }
    setBusy(true);
    try {
      const payload =
        chainFamily === "solana"
          ? {
              chainFamily: "solana",
              network: solanaNetwork,
              destinationType,
              address: address.trim(),
              tokenAddress: tokenAddress.trim(),
            }
          : {
              chainFamily: "evm",
              chainId: Number(evmChainId),
              destinationType,
              address: address.trim(),
              tokenAddress: tokenAddress.trim(),
            };
      const res = await fetch("/api/payout-destinations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) {
        flash?.("error", json?.error || "Could not save USDC payout destination.");
      } else {
        const railLabel = chainFamily === "solana" ? "Solana SPL" : "EVM ERC20";
        flash?.("ok", `Saved ${railLabel} USDC payout destination.`);
      }
    } catch (err) {
      flash?.("error", err?.message || "Failed to save payout destination.");
    } finally {
      setBusy(false);
    }
  }

  async function connectBrowserWallet() {
    if (chainFamily === "solana") {
      const provider =
        typeof window !== "undefined" ? window.solana || window.phantom?.solana : null;
      if (!provider) {
        flash?.(
          "error",
          "No injected Solana wallet found — use your Privy Solana wallet or install Phantom/Backpack.",
        );
        return;
      }
      try {
        const resp = await provider.connect();
        const pubkey = resp?.publicKey?.toString() || provider.publicKey?.toString() || "";
        if (pubkey) {
          setConnectedSolana(pubkey);
          flash?.("ok", `Connected Solana wallet ${pubkey.slice(0, 6)}…${pubkey.slice(-4)}`);
        }
      } catch (err) {
        flash?.("error", err?.message || "Solana wallet connection cancelled.");
      }
      return;
    }

    if (typeof window === "undefined" || !window.ethereum) {
      flash?.(
        "error",
        "No injected EVM wallet found — use your Privy embedded wallet or install MetaMask/Rabby.",
      );
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      if (accounts?.[0]) {
        setConnectedEvm(accounts[0]);
        flash?.("ok", `Connected EVM wallet ${accounts[0].slice(0, 6)}…${accounts[0].slice(-4)}`);
      }
    } catch (err) {
      flash?.("error", err?.message || "Wallet connection cancelled.");
    }
  }

  async function checkClaimable() {
    if (chainFamily === "solana") {
      if (!isValidSolanaAddress(address)) {
        flash?.("error", "Enter a valid Solana splitter PDA or vault address first.");
        return;
      }
      setBusy(true);
      try {
        const cfg = SOLANA_NETWORK_CONFIG[solanaNetwork] || SOLANA_NETWORK_CONFIG.devnet;
        const rpcRes = await fetch(cfg.rpcUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "getTokenAccountsByOwner",
            params: [
              address.trim(),
              { mint: tokenAddress.trim() || cfg.usdcMint },
              { encoding: "jsonParsed" },
            ],
          }),
        });
        const rpcJson = await rpcRes.json();
        if (rpcJson?.error) {
          flash?.("error", `Solana RPC error: ${rpcJson.error.message}`);
        } else {
          const accounts = rpcJson?.result?.value || [];
          const totalMicros = accounts.reduce(
            (sum, acc) =>
              sum + BigInt(acc?.account?.data?.parsed?.info?.tokenAmount?.amount || "0"),
            0n,
          );
          setAvailableMicros(totalMicros);
          flash?.("ok", `Solana SPL USDC vault balance: ${formatUsdc(totalMicros)}`);
        }
      } catch (err) {
        flash?.("error", err?.message || "Failed to query Solana SPL USDC vault.");
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!isValidEvmAddress(address) || !isValidEvmAddress(activeWalletAddress)) {
      flash?.("error", "Enter a valid EVM splitter contract address and connect an EVM wallet first.");
      return;
    }
    setBusy(true);
    try {
      const cfg = EVM_CHAIN_CONFIG[Number(evmChainId)] || EVM_CHAIN_CONFIG[84532];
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
    if (chainFamily !== "evm") return;
    if (!isValidEvmAddress(address) || !isValidEvmAddress(activeWalletAddress)) {
      flash?.("error", "Valid EVM splitter address and connected EVM wallet required.");
      return;
    }
    setBusy(true);
    setTxHash("");
    try {
      const rawChainId = Number(evmChainId);
      const effectiveChainId =
        Number.isInteger(rawChainId) && EVM_CHAIN_CONFIG[rawChainId] ? rawChainId : 84532;
      const cfg = EVM_CHAIN_CONFIG[effectiveChainId];
      const hexChainId = `0x${effectiveChainId.toString(16)}`;
      const data = encodeWithdrawAllCall(activeWalletAddress, tokenAddress || cfg.usdcAddress);
      let provider = null;
      if (privyEvmWallet && activeWalletAddress === privyEvmWallet.address && privyEvmWallet.getEthereumProvider) {
        if (privyEvmWallet.switchChain) {
          try {
            await privyEvmWallet.switchChain(effectiveChainId);
          } catch (switchErr) {
            throw new Error(
              `Please switch your wallet to ${cfg.name} (chain ${effectiveChainId}) before withdrawing USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
            );
          }
        }
        provider = await privyEvmWallet.getEthereumProvider();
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
              `Please switch your wallet to ${cfg.name} (chain ${effectiveChainId}) before withdrawing USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
            );
          }
        }
      } else if (typeof window !== "undefined" && window.ethereum) {
        provider = window.ethereum;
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
            `Please switch your wallet to ${cfg.name} (chain ${effectiveChainId}) before withdrawing USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
          );
        }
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

  const evmCfg = EVM_CHAIN_CONFIG[Number(evmChainId)] || EVM_CHAIN_CONFIG[84532];
  const solCfg = SOLANA_NETWORK_CONFIG[solanaNetwork] || SOLANA_NETWORK_CONFIG.devnet;
  const solanaAccountUrl =
    chainFamily === "solana" && isValidSolanaAddress(address)
      ? `${solCfg.explorerBaseUrl}/account/${encodeURIComponent(address.trim())}${solanaNetwork === "devnet" ? "?cluster=devnet" : ""}`
      : "";

  return (
    <section className="panel" style={{ marginBottom: 0 }}>
      <h2>Dual-Chain USDC Payouts &amp; MultiSplitter Claim</h2>
      <p className="muted">
        Route creator Panorama ad settlements in <strong>USDC</strong> to either{" "}
        <strong>Solana (SPL USDC — native to Panorama)</strong> or{" "}
        <strong>Ethereum / Base (ERC20 USDC)</strong> via a solo wallet or collaborator MultiSplitter.
      </p>

      <form onSubmit={saveDestination}>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="split-family">Settlement rail (USDC)</label>
            <select
              id="split-family"
              value={chainFamily}
              onChange={(e) => handleChainFamilyChange(e.target.value)}
            >
              <option value="solana">Solana (SPL USDC — native to Panorama)</option>
              <option value="evm">Ethereum / Base (ERC20 USDC)</option>
            </select>
          </div>

          {chainFamily === "solana" ? (
            <div className="field">
              <label htmlFor="split-sol-net">Solana cluster</label>
              <select
                id="split-sol-net"
                value={solanaNetwork}
                onChange={(e) => {
                  const net = e.target.value;
                  setSolanaNetwork(net);
                  setTokenAddress(SOLANA_NETWORK_CONFIG[net]?.usdcMint || "");
                }}
              >
                <option value="devnet">Solana Devnet (Testnet)</option>
                <option value="mainnet-beta">Solana Mainnet-Beta</option>
              </select>
            </div>
          ) : (
            <div className="field">
              <label htmlFor="split-chain">EVM network</label>
              <select
                id="split-chain"
                value={evmChainId}
                onChange={(e) => {
                  const nextId = Number(e.target.value);
                  setEvmChainId(nextId);
                  setTokenAddress(EVM_CHAIN_CONFIG[nextId]?.usdcAddress || "");
                }}
              >
                <option value={1}>Ethereum Mainnet (1)</option>
                <option value={8453}>Base Mainnet (8453)</option>
                <option value={11155111}>Ethereum Sepolia (11155111)</option>
                <option value={84532}>Base Sepolia (84532)</option>
              </select>
            </div>
          )}
        </div>

        <div className="field">
          <label htmlFor="split-type">Destination type</label>
          <select
            id="split-type"
            value={destinationType}
            onChange={(e) => setDestinationType(e.target.value)}
          >
            <option value="splitter">
              {chainFamily === "solana"
                ? "Collaborator MultiSplitter PDA (FTDP SPL USDC)"
                : "Collaborator MultiSplitter (FTDP ERC20 USDC)"}
            </option>
            <option value="wallet">
              {chainFamily === "solana"
                ? "Solo Solana Wallet (Phantom / Squads / Privy)"
                : "Solo EVM Wallet (EOA / Safe / Privy)"}
            </option>
          </select>
        </div>

        <div className="grid-2">
          <div className="field">
            <label htmlFor="split-addr">
              {destinationType === "splitter"
                ? chainFamily === "solana"
                  ? "Solana splitter PDA / vault address"
                  : "EVM splitter contract address"
                : chainFamily === "solana"
                  ? "Recipient Solana wallet"
                  : "Recipient EVM wallet"}
            </label>
            <input
              id="split-addr"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder={chainFamily === "solana" ? "Base58 public key…" : "0x…"}
            />
          </div>
          <div className="field">
            <label htmlFor="split-token">
              {chainFamily === "solana" ? "SPL USDC mint address" : "ERC20 USDC token address"}
            </label>
            <input
              id="split-token"
              value={tokenAddress}
              onChange={(e) => setTokenAddress(e.target.value)}
              placeholder={chainFamily === "solana" ? "SPL mint…" : "0x…"}
            />
          </div>
        </div>

        <div className="cta-row">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Saving…" : "Save USDC destination"}
          </button>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={connectBrowserWallet}>
            {activeWalletAddress
              ? `${chainFamily === "solana" ? "Solana" : "EVM"} wallet: ${activeWalletAddress.slice(0, 6)}…${activeWalletAddress.slice(-4)}`
              : chainFamily === "solana"
                ? "Connect Solana wallet"
                : "Connect EVM wallet"}
          </button>
        </div>
      </form>

      {destinationType === "splitter" ? (
        <div className="cta-row" style={{ marginTop: "0.85rem" }}>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={checkClaimable}>
            {chainFamily === "solana" ? "Check Solana USDC vault" : "Check EVM USDC allotment"}
          </button>
          {chainFamily === "evm" ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={withdrawOnChain}>
              Withdraw available USDC
            </button>
          ) : null}
          {availableMicros !== null ? (
            <span className="badge badge--ok">
              {chainFamily === "solana" ? "Vault:" : "Claimable:"} {formatUsdc(availableMicros)}
            </span>
          ) : null}
          {solanaAccountUrl ? (
            <a
              className="btn btn-sm btn-secondary"
              href={solanaAccountUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              View on Solscan
            </a>
          ) : null}
          {chainFamily === "evm" && txHash ? (
            <a
              className="btn btn-sm btn-secondary"
              href={`${evmCfg.explorerBaseUrl}/tx/${encodeURIComponent(txHash)}`}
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
