"use client";

import { useCallback, useEffect, useState } from "react";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import {
  useSignAndSendTransaction,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { sendPrivySolanaTransaction } from "@/lib/solana/privySolana";
import {
  EVM_CHAIN_CONFIG,
  decodeUint256Hex,
  isValidEvmAddress,
} from "@/lib/revenue/splitter";
import {
  browserSolanaRpcUrl,
  centsToMicroUsdc,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  encodeErc20BalanceOfCall,
  encodeErc20TransferCall,
  formatMicroUsdc,
  waitForSolanaTxConfirmed,
} from "@/lib/usdc/escrowClient";

const IS_MAINNET_ENV = ["mainnet", "mainnet-beta"].includes(
  String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").trim().toLowerCase(),
);
const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

function buildBountyMemoInstruction(fromPubkey, escrow, requestId) {
  const rawBountyId = String(escrow?.bountyId || "").trim();
  const rawReqId = String(escrow?.requestId || requestId || "").trim();
  let memoText = "";
  if (rawBountyId) {
    memoText = rawBountyId.startsWith("bty_") ? rawBountyId : `bty_${rawBountyId}`;
  } else if (rawReqId) {
    memoText = rawReqId.startsWith("req_") ? rawReqId : `req_${rawReqId}`;
  }
  if (!memoText) return null;
  return new TransactionInstruction({
    keys: [{ pubkey: fromPubkey, isSigner: true, isWritable: false }],
    programId: MEMO_PROGRAM_ID,
    data: new TextEncoder().encode(memoText),
  });
}

function formatSol(lamports) {
  const sol = Number(lamports || 0) / 1e9;
  if (sol === 0) return "0 SOL";
  if (sol < 0.0001) return `${lamports} lamports`;
  return `${sol.toFixed(6)} SOL`;
}

/**
 * Dual-chain bounty escrow funding component supporting:
 * - Solana SPL USDC (Privy Solana wallet or injected Phantom/Backpack)
 * - Ethereum / Base ERC20 USDC (Privy EVM wallet or injected MetaMask/Rabby)
 * - Legacy native SOL fallback
 */
export function SolanaFundButton({ requestId, refreshKey = 0, onFunded, flash }) {
  const { authenticated } = usePrivy();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  const { wallets: solanaWallets, ready: solWalletsReady } = useSolanaWallets();
  const { wallets: evmWallets } = useWallets();

  const [loading, setLoading] = useState(false);
  const [fetchingInfo, setFetchingInfo] = useState(false);
  const [escrow, setEscrow] = useState(null);
  const [infoError, setInfoError] = useState("");
  const [connectedSolana, setConnectedSolana] = useState("");
  const [connectedEvm, setConnectedEvm] = useState("");
  const [pendingTx, setPendingTx] = useState(null); // { signature, fromWallet, rail, chainId, network, tokenAddress }
  const [localRefresh, setLocalRefresh] = useState(0);

  // Strictly lock funding rail & EVM chainId to the stored bounty's configuration
  const selectedRail =
    escrow?.chainFamily === "evm"
      ? "evm_usdc"
      : String(escrow?.asset || "USDC").toUpperCase() === "SOL"
        ? "solana_privy"
        : "solana_usdc";
  const solNetMainnet =
    IS_MAINNET_ENV ||
    ["mainnet", "mainnet-beta"].includes(String(escrow?.solanaUsdc?.network || "").trim().toLowerCase());
  const fallbackEvmChain = solNetMainnet ? 8453 : 84532;
  const parsedEscrowChainId = Number(escrow?.evmUsdc?.chainId);
  const selectedEvmChainId =
    Number.isInteger(parsedEscrowChainId) &&
    EVM_CHAIN_CONFIG[parsedEscrowChainId] &&
    !(solNetMainnet && (parsedEscrowChainId === 11155111 || parsedEscrowChainId === 84532))
      ? parsedEscrowChainId
      : fallbackEvmChain;

  const privySolWallet = solanaWallets[0] || null;
  const privyEvmWallet = evmWallets[0] || null;
  const activeSolAddress = connectedSolana || privySolWallet?.address || "";
  const activeEvmAddress = connectedEvm || privyEvmWallet?.address || "";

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
  }, [requestId, authenticated, refreshKey, localRefresh]);

  const verifyOnServer = useCallback(
    async ({ signature, fromWallet, rail, chainId, network, tokenAddress }) => {
      const res = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty/fund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          txRef: signature,
          fromWallet,
          rail,
          chainId,
          network,
          tokenAddress,
        }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(j.error || "Fund verification failed");
      }
      setPendingTx(null);
      setEscrow((prev) => (prev ? { ...prev, bountyStatus: "funded" } : prev));
      flash?.("ok", `Bounty escrow funded on-chain (${signature.slice(0, 10)}…)`);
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

  const connectExternalWallet = useCallback(async () => {
    if (selectedRail === "evm_usdc") {
      if (typeof window === "undefined" || !window.ethereum) {
        flash?.("error", "No injected EVM wallet found — use your Privy EVM wallet or install MetaMask/Rabby.");
        return;
      }
      try {
        const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
        if (accounts?.[0]) {
          setConnectedEvm(accounts[0]);
          flash?.("ok", `Connected EVM wallet ${accounts[0].slice(0, 6)}…${accounts[0].slice(-4)}`);
        }
      } catch (e) {
        flash?.("error", e?.message || "EVM wallet connection cancelled.");
      }
      return;
    }

    const provider = typeof window !== "undefined" ? window.phantom?.solana || window.solana : null;
    if (!provider) {
      flash?.("error", "No injected Solana wallet found — use your Privy Solana wallet or install Phantom/Backpack.");
      return;
    }
    try {
      const resp = await provider.connect();
      const pubkey = resp?.publicKey?.toString() || provider.publicKey?.toString() || "";
      if (pubkey) {
        setConnectedSolana(pubkey);
        flash?.("ok", `Connected Solana wallet ${pubkey.slice(0, 6)}…${pubkey.slice(-4)}`);
      }
    } catch (e) {
      flash?.("error", e?.message || "Solana wallet connection cancelled.");
    }
  }, [selectedRail, flash]);

  const fundSolanaUsdc = useCallback(async () => {
    const solCfg = escrow?.solanaUsdc;
    if (!solCfg?.configured || !solCfg.treasuryAddress) {
      flash?.("error", "Solana USDC escrow treasury is not configured on this deployment.");
      return;
    }
    if (!activeSolAddress) {
      flash?.("error", "Connect a Solana wallet (Privy or Phantom/Backpack) first.");
      return;
    }

    setLoading(true);
    flash?.("", "");
    try {
      const conn = new Connection(browserSolanaRpcUrl(solCfg.rpcUrl), "confirmed");
      const fromPubkey = new PublicKey(activeSolAddress);
      const treasuryPubkey = new PublicKey(solCfg.treasuryAddress);
      const mintPubkey = new PublicKey(solCfg.usdcMint);
      const requiredMicroUsdc = centsToMicroUsdc(escrow.amountCents);
      const destAta = deriveAssociatedTokenAddress(treasuryPubkey, mintPubkey);

      // 1. Pre-check SOL balance for tx fee (+ ATA creation rent if treasury ATA doesn't exist yet)
      const [solBalance, destAtaInfo] = await Promise.all([
        conn.getBalance(fromPubkey, "confirmed"),
        conn.getAccountInfo(destAta, "confirmed").catch(() => null),
      ]);
      const needsAtaRent = !destAtaInfo;
      const minFeeLamports = needsAtaRent ? 2_100_000 : 15_000;
      if (solBalance < minFeeLamports) {
        const feeDesc = needsAtaRent
          ? "transaction fees + first-time USDC account rent (~0.0021 SOL)"
          : "transaction fees";
        const hint =
          solCfg.network === "devnet"
            ? " Request devnet SOL from https://faucet.solana.com for network fees."
            : " Add a tiny amount of SOL for network fees.";
        throw new Error(
          `Insufficient SOL for ${feeDesc} on ${solCfg.network} (wallet has ${formatSol(solBalance)}, need at least ${formatSol(minFeeLamports)}).${hint}`,
        );
      }

      // 2. Pre-check SPL USDC balance before prompting wallet
      const tokenAccounts = await conn.getParsedTokenAccountsByOwner(fromPubkey, {
        mint: mintPubkey,
      });
      let bestSourceAta = null;
      let bestSourceAmount = 0n;
      let totalUsdc = 0n;
      for (const acc of tokenAccounts.value || []) {
        const amt = BigInt(acc?.account?.data?.parsed?.info?.tokenAmount?.amount || "0");
        totalUsdc += amt;
        if (amt > bestSourceAmount) {
          bestSourceAmount = amt;
          bestSourceAta = acc.pubkey;
        }
      }
      if (totalUsdc < requiredMicroUsdc || !bestSourceAta || bestSourceAmount < requiredMicroUsdc) {
        throw new Error(
          `Insufficient Solana SPL USDC on ${solCfg.network}: wallet has ${formatMicroUsdc(totalUsdc)}, need ${formatMicroUsdc(requiredMicroUsdc)}.`,
        );
      }

      const { blockhash } = await conn.getLatestBlockhash("confirmed");

      const tx = new Transaction({
        feePayer: fromPubkey,
        recentBlockhash: blockhash,
      }).add(
        createAssociatedTokenAccountIdempotentInstruction({
          payer: fromPubkey,
          ata: destAta,
          owner: treasuryPubkey,
          mint: mintPubkey,
        }),
        createSplTransferCheckedInstruction({
          sourceAta: bestSourceAta,
          mint: mintPubkey,
          destinationAta: destAta,
          owner: fromPubkey,
          amountMicroUsdc: requiredMicroUsdc,
        }),
      );
      const memoIx = buildBountyMemoInstruction(fromPubkey, escrow, requestId);
      if (memoIx) tx.add(memoIx);

      let signature = "";
      if (privySolWallet && activeSolAddress === privySolWallet.address) {
        signature = await sendPrivySolanaTransaction({
          signAndSendTransaction,
          transaction: tx,
          wallet: privySolWallet,
          network: solCfg.network,
        });
      } else {
        const provider = typeof window !== "undefined" ? window.phantom?.solana || window.solana : null;
        if (!provider?.signAndSendTransaction) {
          throw new Error("Connected Solana wallet does not support signAndSendTransaction.");
        }
        const sent = await provider.signAndSendTransaction(tx);
        signature = typeof sent === "string" ? sent : sent?.signature || "";
      }

      if (!signature) throw new Error("Wallet did not return a transaction signature.");

      const txInfo = {
        signature,
        fromWallet: activeSolAddress,
        rail: "solana_usdc",
        network: solCfg.network,
        tokenAddress: solCfg.usdcMint,
      };
      setPendingTx(txInfo);
      flash?.("ok", "SPL USDC transfer submitted — waiting for Solana confirmation…");

      await waitForSolanaTxConfirmed(conn, signature, 25_000);
      await verifyOnServer(txInfo);
    } catch (e) {
      flash?.("error", e?.message || "Solana USDC funding failed");
    } finally {
      setLoading(false);
    }
  }, [escrow, requestId, activeSolAddress, privySolWallet, signAndSendTransaction, verifyOnServer, flash]);

  const fundEvmUsdc = useCallback(async () => {
    const evmCfg = escrow?.evmUsdc;
    if (!evmCfg?.configured || !isValidEvmAddress(evmCfg.treasuryAddress)) {
      flash?.(
        "error",
        "Ethereum / Base USDC treasury (EVM_ESCROW_TREASURY) is not configured on this deployment yet.",
      );
      return;
    }
    if (!isValidEvmAddress(activeEvmAddress)) {
      flash?.("error", "Connect an EVM wallet (Privy or MetaMask/Rabby) first.");
      return;
    }

    const isSolMainnet =
      IS_MAINNET_ENV ||
      ["mainnet", "mainnet-beta"].includes(String(escrow?.solanaUsdc?.network || "").trim().toLowerCase());
    const fallbackChainId = isSolMainnet ? 8453 : 84532;
    const rawChainId = Number(selectedEvmChainId || evmCfg.chainId || fallbackChainId);
    const effectiveChainId =
      Number.isInteger(rawChainId) && EVM_CHAIN_CONFIG[rawChainId] ? rawChainId : fallbackChainId;
    const chainMeta = EVM_CHAIN_CONFIG[effectiveChainId];
    const tokenAddress =
      effectiveChainId === Number(evmCfg.chainId) && isValidEvmAddress(evmCfg.usdcAddress)
        ? evmCfg.usdcAddress
        : chainMeta.usdcAddress;
    const requiredMicroUsdc = centsToMicroUsdc(escrow.amountCents);

    setLoading(true);
    flash?.("", "");
    try {
      // 1. Pre-check ERC20 USDC balanceOf via JSON-RPC before prompting wallet
      const balData = encodeErc20BalanceOfCall(activeEvmAddress);
      const rpcRes = await fetch(chainMeta.rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "eth_call",
          params: [{ to: tokenAddress, data: balData }, "latest"],
        }),
      });
      const rpcJson = await rpcRes.json().catch(() => ({}));
      if (!rpcJson?.error && rpcJson?.result) {
        const balance = decodeUint256Hex(rpcJson.result);
        if (balance < requiredMicroUsdc) {
          throw new Error(
            `Insufficient ERC20 USDC on ${chainMeta.name}: wallet has ${formatMicroUsdc(balance)}, need ${formatMicroUsdc(requiredMicroUsdc)}.`,
          );
        }
      }

      // 2. Resolve EVM provider & switch chain (never swallow chain-switch errors)
      let provider = null;
      const hexChainId = `0x${effectiveChainId.toString(16)}`;
      if (privyEvmWallet && activeEvmAddress === privyEvmWallet.address && privyEvmWallet.getEthereumProvider) {
        if (privyEvmWallet.switchChain) {
          try {
            await privyEvmWallet.switchChain(effectiveChainId);
          } catch (switchErr) {
            throw new Error(
              `Please switch your wallet to ${chainMeta.name} (chain ${effectiveChainId}) before sending USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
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
              `Please switch your wallet to ${chainMeta.name} (chain ${effectiveChainId}) before sending USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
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
            `Please switch your wallet to ${chainMeta.name} (chain ${effectiveChainId}) before sending USDC${switchErr?.message ? ` (${switchErr.message})` : ""}.`,
          );
        }
      }
      if (!provider) {
        throw new Error("Connect an EVM wallet (Privy or browser wallet) to send USDC.");
      }

      const data = encodeErc20TransferCall(evmCfg.treasuryAddress, requiredMicroUsdc);
      const txHash = await provider.request({
        method: "eth_sendTransaction",
        params: [{ from: activeEvmAddress, to: tokenAddress, data }],
      });
      if (!txHash) throw new Error("Wallet did not return a transaction hash.");

      const txInfo = {
        signature: String(txHash),
        fromWallet: activeEvmAddress,
        rail: "evm_usdc",
        chainId: effectiveChainId,
        tokenAddress,
      };
      setPendingTx(txInfo);
      flash?.("ok", `ERC20 USDC transfer submitted on ${chainMeta.name} — verifying receipt…`);

      await verifyOnServer(txInfo);
    } catch (e) {
      flash?.("error", e?.message || "Ethereum/Base USDC funding failed");
    } finally {
      setLoading(false);
    }
  }, [escrow, activeEvmAddress, selectedEvmChainId, privyEvmWallet, verifyOnServer, flash]);

  const fundNativeSol = useCallback(async () => {
    if (!escrow?.treasuryAddress || !escrow?.lamports) {
      flash?.("error", "Solana SOL escrow is not configured right now.");
      return;
    }
    if (!activeSolAddress) {
      flash?.("error", "Connect a Solana wallet first.");
      return;
    }
    setLoading(true);
    flash?.("", "");
    try {
      const conn = new Connection(browserSolanaRpcUrl(escrow.rpcUrl), "confirmed");
      const fromPubkey = new PublicKey(activeSolAddress);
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

      const { blockhash } = await conn.getLatestBlockhash("confirmed");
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
      const memoIx = buildBountyMemoInstruction(fromPubkey, escrow, requestId);
      if (memoIx) tx.add(memoIx);

      let signature = "";
      if (privySolWallet && activeSolAddress === privySolWallet.address) {
        signature = await sendPrivySolanaTransaction({
          signAndSendTransaction,
          transaction: tx,
          wallet: privySolWallet,
          network: escrow.network,
        });
      } else {
        const provider = typeof window !== "undefined" ? window.phantom?.solana || window.solana : null;
        if (!provider?.signAndSendTransaction) {
          throw new Error("Connected Solana wallet does not support signAndSendTransaction.");
        }
        const sent = await provider.signAndSendTransaction(tx);
        signature = typeof sent === "string" ? sent : sent?.signature || "";
      }

      const txInfo = {
        signature,
        fromWallet: activeSolAddress,
        rail: "solana_privy",
      };
      setPendingTx(txInfo);
      flash?.("ok", "SOL transaction submitted — waiting for Solana confirmation…");

      await waitForSolanaTxConfirmed(conn, signature, 25_000);
      await verifyOnServer(txInfo);
    } catch (e) {
      flash?.("error", e?.message || "SOL funding failed");
    } finally {
      setLoading(false);
    }
  }, [escrow, requestId, activeSolAddress, privySolWallet, signAndSendTransaction, verifyOnServer, flash]);

  const handleFund = useCallback(() => {
    if (selectedRail === "evm_usdc") return fundEvmUsdc();
    if (selectedRail === "solana_privy") return fundNativeSol();
    return fundSolanaUsdc();
  }, [selectedRail, fundEvmUsdc, fundNativeSol, fundSolanaUsdc]);

  if (!requestId) return null;
  if (fetchingInfo) return <p className="muted">Checking bounty escrow…</p>;
  if (!escrow?.hasBounty) {
    return <p className="muted">Set a USDC bounty above to unlock on-chain ETH or Solana funding.</p>;
  }
  if (escrow.bountyStatus === "funded" || escrow.bountyStatus === "settled" || escrow.bountyStatus === "settling") {
    return (
      <p className="msg ok" style={{ marginTop: "0.4rem" }}>
        Bounty (${(Number(escrow.amountCents || 0) / 100).toFixed(2)} {escrow.asset || "USDC"}) status:{" "}
        <strong>{escrow.bountyStatus}</strong>
      </p>
    );
  }
  if (!escrow.configured) {
    return <p className="muted">{infoError || "On-chain escrow is not enabled on this deployment."}</p>;
  }

  const usdAmount = (Number(escrow.amountCents || 0) / 100).toFixed(2);
  const feePct = ((Number(escrow.platformFeeBps ?? 350)) / 100).toFixed(1);
  const netUsd = (
    Number(
      escrow.netPoolCents ??
        Math.max(0, Number(escrow.amountCents || 0) - Math.round((Number(escrow.amountCents || 0) * 350) / 10_000)),
    ) / 100
  ).toFixed(2);
  const solUsdcReady = Boolean(escrow.solanaUsdc?.configured);
  const evmUsdcReady = Boolean(escrow.evmUsdc?.configured);

  return (
    <div style={{ marginTop: "0.6rem" }}>
      <p className="muted" style={{ margin: "0 0 0.5rem" }}>
        Bounty escrow: <strong>${usdAmount} USDC</strong> (<strong>${netUsd} USDC</strong> net to
        top <strong>{escrow.minTopPercentile || 20}%</strong> commenters · {feePct}% platform fee)
        {escrow.termsNote ? ` · ${escrow.termsNote}` : ""}
      </p>

      <div className="cta-row" style={{ marginBottom: "0.55rem" }}>
        <button
          type="button"
          className={selectedRail === "solana_usdc" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
          disabled={selectedRail !== "solana_usdc"}
          title={selectedRail !== "solana_usdc" ? "Locked to the bounty's configured rail" : undefined}
        >
          Solana SPL USDC ({escrow.solanaUsdc?.network || "devnet"})
        </button>
        <button
          type="button"
          className={selectedRail === "evm_usdc" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
          disabled={selectedRail !== "evm_usdc"}
          title={selectedRail !== "evm_usdc" ? "Locked to the bounty's configured rail" : undefined}
        >
          Ethereum / Base USDC
        </button>
        <button
          type="button"
          className={selectedRail === "solana_privy" ? "btn btn-sm btn-primary" : "btn btn-sm btn-secondary"}
          disabled={selectedRail !== "solana_privy"}
          title={selectedRail !== "solana_privy" ? "Locked to the bounty's configured rail" : undefined}
        >
          Native SOL ({formatSol(escrow.lamports)})
        </button>
      </div>

      {selectedRail === "evm_usdc" ? (
        <div className="field" style={{ maxWidth: 320, marginBottom: "0.55rem" }}>
          <label htmlFor={`evm-fund-chain-${requestId}`}>Ethereum / Base network (locked to bounty)</label>
          <select
            id={`evm-fund-chain-${requestId}`}
            value={selectedEvmChainId}
            disabled
          >
            <option value={selectedEvmChainId}>
              {EVM_CHAIN_CONFIG[selectedEvmChainId]?.name || `Chain ${selectedEvmChainId}`} (ERC20 USDC)
            </option>
          </select>
        </div>
      ) : null}

      {selectedRail === "evm_usdc" && !evmUsdcReady ? (
        <p className="muted" style={{ fontSize: "0.85rem", marginBottom: "0.5rem" }}>
          Ethereum/Base escrow treasury (<code>EVM_ESCROW_TREASURY</code>) is not set yet on this
          deployment — switch to Solana SPL USDC or add <code>EVM_ESCROW_TREASURY</code> in Vercel env.
        </p>
      ) : null}

      {pendingTx ? (
        <div className="cta-row">
          <button type="button" className="btn btn-primary" disabled={loading} onClick={retryVerify}>
            {loading ? "Verifying…" : `Verify submitted tx (${pendingTx.signature.slice(0, 10)}…)`}
          </button>
        </div>
      ) : (
        <div className="cta-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              loading ||
              !authenticated ||
              (selectedRail !== "evm_usdc" && !solWalletsReady && !activeSolAddress) ||
              (selectedRail === "solana_usdc" && !solUsdcReady) ||
              (selectedRail === "evm_usdc" && !evmUsdcReady)
            }
            onClick={handleFund}
          >
            {loading
              ? "Confirming on-chain…"
              : selectedRail === "evm_usdc"
                ? `Fund $${usdAmount} USDC on ${EVM_CHAIN_CONFIG[selectedEvmChainId]?.name || "EVM"}`
                : selectedRail === "solana_privy"
                  ? `Fund ${formatSol(escrow.lamports)} on Solana`
                  : `Fund $${usdAmount} SPL USDC on Solana`}
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={loading}
            onClick={connectExternalWallet}
          >
            {selectedRail === "evm_usdc"
              ? activeEvmAddress
                ? `EVM: ${activeEvmAddress.slice(0, 6)}…${activeEvmAddress.slice(-4)}`
                : "Connect EVM wallet"
              : activeSolAddress
                ? privySolWallet && activeSolAddress === privySolWallet.address
                  ? "Use Phantom / Browser Wallet"
                  : `Solana: ${activeSolAddress.slice(0, 6)}…${activeSolAddress.slice(-4)}`
                : "Connect Phantom / Browser Wallet"}
          </button>
        </div>
      )}
    </div>
  );
}
