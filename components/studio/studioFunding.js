import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";

const SOLANA_MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
import { uploadSignedMediaFile } from "@/lib/media/uploadClient";
import { EVM_CHAIN_CONFIG, SOLANA_NETWORK_CONFIG } from "@/lib/revenue/splitter";
import {
  browserSolanaRpcUrl,
  centsToMicroUsdc,
  createAssociatedTokenAccountIdempotentInstruction,
  createSplTransferCheckedInstruction,
  deriveAssociatedTokenAddress,
  encodeErc20TransferCall,
  formatMicroUsdc,
  waitForSolanaTxConfirmed,
} from "@/lib/usdc/escrowClient";
import { sendPrivySolanaTransaction } from "@/lib/solana/privySolana";
import { canonicalYouTubeWatchUrl } from "@/lib/videoSource";
import { detectSolanaProvider } from "@/components/WalletPickerModal";

/**
 * Connects an external browser wallet synchronously inside the user's click gesture
 * so popup blockers never interfere.
 */
export async function preconnectChosenWallet(walletKind, setBusyStage) {
  if (walletKind === "phantom" || walletKind === "backpack" || walletKind === "solflare") {
    const provider = detectSolanaProvider(walletKind);
    if (!provider?.connect) {
      throw new Error(
        `Could not find ${walletKind} browser extension. Make sure it is unlocked and enabled.`,
      );
    }
    setBusyStage(`Connecting ${walletKind}…`);
    const resp = await provider.connect();
    const preconnectedAddress =
      resp?.publicKey?.toString?.() || provider.publicKey?.toString?.() || "";
    if (!preconnectedAddress) {
      throw new Error(`Wallet connection was canceled in ${walletKind}.`);
    }
    return { walletKind, preconnectedProvider: provider, preconnectedAddress };
  }

  if (walletKind === "metamask") {
    if (typeof window === "undefined" || !window.ethereum) {
      throw new Error("No EVM browser wallet detected. Install MetaMask or Rabby and refresh.");
    }
    setBusyStage("Connecting EVM wallet…");
    const accts = await window.ethereum.request({ method: "eth_requestAccounts" });
    const preconnectedAddress = Array.isArray(accts) ? accts[0] || "" : "";
    if (!preconnectedAddress) {
      throw new Error("Wallet connection was canceled.");
    }
    return { walletKind, preconnectedProvider: window.ethereum, preconnectedAddress };
  }

  return { walletKind, preconnectedProvider: null, preconnectedAddress: "" };
}

/**
 * Creates a video record via YouTube link or Vercel Blob file upload when needed.
 */
export async function ensureStudioVideo({
  selectedExistingVideo,
  sourceMode,
  parsedYoutubeId,
  file,
  title,
  prompt,
  setBusyStage,
  setUploadPct,
}) {
  if (selectedExistingVideo?.id) {
    return { video: selectedExistingVideo, uploadedNewFile: false };
  }

  if (sourceMode === "youtube" && parsedYoutubeId) {
    setBusyStage("Linking YouTube video…");
    setUploadPct(60);
    const vRes = await fetch("/api/videos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        youtubeUrl: canonicalYouTubeWatchUrl(parsedYoutubeId),
        title: title.trim(),
        description: prompt.trim(),
      }),
    });
    const vJson = await vRes.json().catch(() => ({}));
    if (!vRes.ok || !vJson.video) {
      throw new Error(vJson.error || "Could not save YouTube video");
    }
    return { video: vJson.video, uploadedNewFile: false };
  }

  if (file) {
    setBusyStage("Uploading video…");
    const signRes = await fetch("/api/uploads/sign", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        filename: file.name,
        sizeBytes: file.size,
        title: title.trim(),
      }),
    });
    const signJson = await signRes.json().catch(() => ({}));
    if (!signRes.ok) throw new Error(signJson.error || "Could not prepare upload");

    setUploadPct(4);
    const uploaded = await uploadSignedMediaFile({
      signJson,
      file,
      onProgress: (pct) => {
        setUploadPct(Math.min(85, Math.max(5, Math.round(pct * 0.85))));
      },
    });
    setUploadPct(88);

    setBusyStage("Saving video…");
    const vRes = await fetch("/api/videos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        storageKey: uploaded.storageKey || signJson.storageKey,
        blobUrl: uploaded.blobUrl,
        streamUrl: uploaded.streamUrl || "",
        thumbnailUrl: uploaded.thumbnailUrl || "",
        uploadReceipt: uploaded.uploadReceipt || signJson.uploadReceipt || "",
        title: title.trim(),
        description: prompt.trim(),
        filename: file.name,
        mimeType: file.type || "video/mp4",
      }),
    });
    const vJson = await vRes.json().catch(() => ({}));
    if (!vRes.ok || !vJson.video) {
      throw new Error(vJson.error || "Could not save video");
    }
    return { video: vJson.video, uploadedNewFile: true };
  }

  throw new Error("Add a video first.");
}

/**
 * Verifies an already-broadcast on-chain USDC bounty deposit with the server.
 */
export async function verifyStudioBountyDeposit(
  pendingTx,
  { setBusyStage, setUploadPct } = {},
) {
  if (!pendingTx?.requestId || !pendingTx?.signature) {
    throw new Error("No pending on-chain deposit to verify.");
  }
  setBusyStage?.("Verifying on-chain USDC deposit…");
  setUploadPct?.(97);
  const fundRes = await fetch(
    `/api/review-requests/${encodeURIComponent(pendingTx.requestId)}/bounty/fund`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        txRef: pendingTx.signature,
        fromWallet: pendingTx.fromWallet,
        rail: pendingTx.rail,
        chainId: pendingTx.chainId,
        network: pendingTx.network,
        tokenAddress: pendingTx.tokenAddress,
      }),
    },
  );
  const fundJson = await fundRes.json().catch(() => ({}));
  if (!fundRes.ok) {
    const err = new Error(
      fundJson.error ||
        "Deposit sent, but on-chain confirmation is still settling — click retry below to verify and publish.",
    );
    err.pendingFundTx = pendingTx;
    throw err;
  }
  if (fundJson.alreadyFunded) {
    return fundJson.txRef || pendingTx.signature;
  }
  return pendingTx.signature;
}

/**
 * Ensures the connected EVM provider is on the target numeric chain before sending a transaction.
 * Aborts with a clear error rather than sending funds on the wrong chain.
 */
async function ensureEvmChain({ provider, targetChainId, chainName, privyWallet = null }) {
  const numericChainId = Number(targetChainId);
  if (!Number.isInteger(numericChainId) || numericChainId <= 0) {
    throw new Error("Invalid EVM chain configuration.");
  }
  const hexChainId = `0x${numericChainId.toString(16)}`;
  const label = chainName || `chain ${numericChainId}`;

  if (privyWallet?.switchChain) {
    try {
      await privyWallet.switchChain(numericChainId);
    } catch (err) {
      const detail = err?.message ? ` (${err.message})` : "";
      throw new Error(`Could not switch wallet to ${label} (chain ${numericChainId})${detail}.`);
    }
    return numericChainId;
  }

  let currentChainId = null;
  try {
    const currentHex = await provider.request?.({ method: "eth_chainId" });
    if (currentHex) {
      const parsed = Number.parseInt(String(currentHex), 16);
      if (Number.isInteger(parsed)) currentChainId = parsed;
    }
  } catch {
    // Proceed to explicit switch below
  }

  if (currentChainId !== numericChainId) {
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: hexChainId }],
      });
    } catch (err) {
      const detail = err?.message ? ` (${err.message})` : "";
      throw new Error(
        `Please switch your wallet to ${label} (chain ${numericChainId}) before sending USDC${detail}.`,
      );
    }

    try {
      const afterHex = await provider.request?.({ method: "eth_chainId" });
      if (afterHex && Number.parseInt(String(afterHex), 16) !== numericChainId) {
        throw new Error(
          `Wallet is still on the wrong network. Switch to ${label} (chain ${numericChainId}) and try again.`,
        );
      }
    } catch (verifyErr) {
      if (verifyErr?.message?.includes("wrong network")) throw verifyErr;
    }
  }

  return numericChainId;
}

/**
 * Locks USDC bounty terms and executes on-chain EVM or Solana SPL USDC funding
 * using Privy v3 `useSignAndSendTransaction` or injected browser wallets.
 */
export async function fundStudioBountyOnChain({
  requestId,
  grossCents,
  selectedRail,
  selectedRule,
  selectedSplit,
  splitMode,
  walletChoice,
  solanaWallets,
  evmWallets,
  signAndSendTransaction,
  pendingFundTx = null,
  onTxBroadcast = null,
  setBusyStage,
  setUploadPct,
}) {
  if (pendingFundTx?.signature && pendingFundTx.requestId === requestId) {
    return verifyStudioBountyDeposit(pendingFundTx, { setBusyStage, setUploadPct });
  }

  setBusyStage("Locking USDC bounty terms…");
  setUploadPct(92);
  const requestedEvmChainId = Number(selectedRail.evmChainId);
  const resolvedEvmChainId =
    Number.isInteger(requestedEvmChainId) && EVM_CHAIN_CONFIG[requestedEvmChainId]
      ? requestedEvmChainId
      : 8453;
  const tokenAddress =
    selectedRail.chainFamily === "evm"
      ? EVM_CHAIN_CONFIG[resolvedEvmChainId]?.usdcAddress || ""
      : SOLANA_NETWORK_CONFIG[selectedRail.solanaNetwork]?.usdcMint || "";

  const btyRes = await fetch(`/api/review-requests/${encodeURIComponent(requestId)}/bounty`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      amountCents: grossCents,
      minTopPercentile: selectedRule.pct,
      asset: "USDC",
      chainFamily: selectedRail.chainFamily,
      network: selectedRail.chainFamily === "solana" ? selectedRail.solanaNetwork : undefined,
      chainId: selectedRail.chainFamily === "evm" ? resolvedEvmChainId : undefined,
      tokenAddress,
      termsNote: `${selectedRule.label} · ${selectedSplit.label}`,
      splitMode,
    }),
  });
  const btyJson = await btyRes.json().catch(() => ({}));
  if (!btyRes.ok) {
    throw new Error(btyJson.error || "Could not save USDC bounty terms");
  }

  setBusyStage("Opening wallet to fund USDC prize pool…");
  setUploadPct(94);
  const escRes = await fetch(
    `/api/solana/escrow-info?requestId=${encodeURIComponent(requestId)}`,
    { credentials: "include" },
  );
  const esc = await escRes.json().catch(() => ({}));
  if (!escRes.ok || !esc.configured) {
    throw new Error(
      esc.error || "On-chain escrow treasury is not configured for this payment rail.",
    );
  }
  const bountyId = String(btyJson?.bounty?.id || btyJson?.bountyId || esc?.bountyId || "").trim();

  if (esc.bountyStatus === "funded" || esc.bountyStatus === "settled") {
    return "";
  }

  const microUsdc = centsToMicroUsdc(grossCents);
  let signature = "";
  let fromWallet = "";
  let effectiveRail = "solana_usdc";
  let effectiveChainId;
  let effectiveNetwork;
  let effectiveTokenAddress = tokenAddress;

  if (selectedRail.chainFamily === "evm") {
    if (!esc.evmUsdc?.configured || !esc.evmUsdc?.treasuryAddress) {
      throw new Error(
        "Ethereum/Base USDC treasury is not configured yet — switch to Solana USDC to fund now.",
      );
    }
    const chainCfg = EVM_CHAIN_CONFIG[resolvedEvmChainId] || EVM_CHAIN_CONFIG[8453];
    const targetChainId = Number(chainCfg?.chainId ?? selectedRail.evmChainId ?? resolvedEvmChainId);
    let provider = null;
    let activePrivyEvmWallet = null;
    if (walletChoice?.walletKind === "metamask" && walletChoice.preconnectedProvider) {
      provider = walletChoice.preconnectedProvider;
      fromWallet = walletChoice.preconnectedAddress;
    } else if (walletChoice?.walletKind === "privy_evm" && evmWallets?.[0]) {
      activePrivyEvmWallet = evmWallets[0];
      fromWallet = evmWallets[0].address;
    } else if (typeof window !== "undefined" && window.ethereum) {
      provider = window.ethereum;
      const accts = await provider.request({ method: "eth_requestAccounts" });
      fromWallet = Array.isArray(accts) ? accts[0] || "" : "";
    } else if (evmWallets?.[0]) {
      activePrivyEvmWallet = evmWallets[0];
      fromWallet = evmWallets[0].address;
    }

    if (activePrivyEvmWallet) {
      await ensureEvmChain({
        provider: null,
        targetChainId,
        chainName: chainCfg.name,
        privyWallet: activePrivyEvmWallet,
      });
      provider = await activePrivyEvmWallet.getEthereumProvider();
      if (!activePrivyEvmWallet.switchChain && provider) {
        await ensureEvmChain({
          provider,
          targetChainId,
          chainName: chainCfg.name,
        });
      }
    } else if (provider) {
      await ensureEvmChain({
        provider,
        targetChainId,
        chainName: chainCfg.name,
      });
    }

    if (!provider || !fromWallet) {
      throw new Error(
        "Connect an Ethereum/Base wallet (MetaMask, Rabby, or Privy) to fund your USDC prize pool before publishing.",
      );
    }

    setBusyStage(`Confirm USDC transfer on ${chainCfg.name} in your wallet…`);
    const data = encodeErc20TransferCall(esc.evmUsdc.treasuryAddress, microUsdc);
    const txHash = await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: fromWallet, to: chainCfg.usdcAddress, data }],
    });
    if (!txHash) throw new Error("Wallet transaction was canceled.");
    signature = String(txHash);
    effectiveRail = "evm_usdc";
    effectiveChainId = targetChainId;
    effectiveTokenAddress = chainCfg.usdcAddress;
    const broadcastTx = {
      requestId,
      signature,
      fromWallet,
      rail: effectiveRail,
      chainId: effectiveChainId,
      network: effectiveNetwork,
      tokenAddress: effectiveTokenAddress,
    };
    onTxBroadcast?.(broadcastTx);
    return verifyStudioBountyDeposit(broadcastTx, { setBusyStage, setUploadPct });
  } else {
    if (!esc.solanaUsdc?.configured || !esc.solanaUsdc?.treasuryAddress) {
      throw new Error("Solana USDC escrow treasury is not configured on this deployment.");
    }
    const usePrivySol = walletChoice?.walletKind === "privy_sol";
    const privySol = usePrivySol ? solanaWallets?.[0] || null : null;
    let injectedSol = !usePrivySol ? walletChoice?.preconnectedProvider || null : null;

    if (usePrivySol && privySol?.address) {
      fromWallet = privySol.address;
    } else if (injectedSol) {
      fromWallet =
        walletChoice?.preconnectedAddress || injectedSol.publicKey?.toString?.() || "";
    } else {
      injectedSol =
        detectSolanaProvider("phantom") ||
        detectSolanaProvider("backpack") ||
        detectSolanaProvider("solflare");
      if (injectedSol?.connect) {
        const resp = await injectedSol.connect();
        fromWallet = resp?.publicKey?.toString?.() || injectedSol.publicKey?.toString?.() || "";
      } else if (solanaWallets?.[0]?.address) {
        fromWallet = solanaWallets[0].address;
      }
    }
    if (!fromWallet) {
      throw new Error(
        "Select Phantom, Backpack, Solflare, or your Privy wallet to fund your USDC prize pool.",
      );
    }

    const conn = new Connection(browserSolanaRpcUrl(esc.solanaUsdc.rpcUrl), "confirmed");
    const mint = esc.solanaUsdc.usdcMint || esc.solanaUsdc.mintAddress || tokenAddress;
    const treasury = esc.solanaUsdc.treasuryAddress;
    if (!mint || !treasury) {
      throw new Error("Solana USDC mint or treasury address is missing.");
    }

    const fromPk = new PublicKey(fromWallet);
    const mintPk = new PublicKey(mint);
    const destAta = deriveAssociatedTokenAddress(treasury, mint);
    const walletTitle =
      walletChoice?.walletKind === "phantom"
        ? "Phantom"
        : walletChoice?.walletKind === "backpack"
          ? "Backpack"
          : walletChoice?.walletKind === "solflare"
            ? "Solflare"
            : "your wallet";

    setBusyStage(`Checking USDC balance in ${walletTitle}…`);
    const [solBalance, destAtaInfo] = await Promise.all([
      conn.getBalance(fromPk, "confirmed"),
      conn.getAccountInfo(destAta, "confirmed").catch(() => null),
    ]);
    const needsAtaRent = !destAtaInfo;
    const minFeeLamports = needsAtaRent ? 2_100_000 : 15_000;
    if (solBalance < minFeeLamports) {
      const feeDesc = needsAtaRent
        ? "network fees + first-time USDC account rent (~0.0021 SOL)"
        : "network fees";
      throw new Error(
        `Insufficient SOL for ${feeDesc} in ${walletTitle} on ${esc.solanaUsdc.network || "Solana"} — add a tiny amount of SOL (0.005 SOL) to cover transaction gas.`,
      );
    }

    const tokenAccounts = await conn.getParsedTokenAccountsByOwner(fromPk, {
      mint: mintPk,
    });
    let sourceAta = deriveAssociatedTokenAddress(fromWallet, mint);
    let bestSourceAmount = 0n;
    let totalUsdc = 0n;
    for (const acc of tokenAccounts.value || []) {
      const amt = BigInt(acc?.account?.data?.parsed?.info?.tokenAmount?.amount || "0");
      totalUsdc += amt;
      if (amt > bestSourceAmount) {
        bestSourceAmount = amt;
        sourceAta = acc.pubkey;
      }
    }
    if (totalUsdc < microUsdc || bestSourceAmount < microUsdc) {
      throw new Error(
        `Insufficient USDC in ${walletTitle} (${esc.solanaUsdc.network || "Solana"}): wallet has ${formatMicroUsdc(totalUsdc)}, need ${formatMicroUsdc(microUsdc)}.`,
      );
    }

    const tx = new Transaction();
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction({
        payer: fromWallet,
        ata: destAta,
        owner: treasury,
        mint,
      }),
    );
    tx.add(
      createSplTransferCheckedInstruction({
        sourceAta,
        mint,
        destinationAta: destAta,
        owner: fromWallet,
        amountMicroUsdc: microUsdc,
      }),
    );
    const memoTag = bountyId
      ? bountyId.startsWith("bty_")
        ? bountyId
        : `bty_${bountyId}`
      : requestId
        ? requestId.startsWith("req_")
          ? requestId
          : `req_${requestId}`
        : "";
    if (memoTag) {
      tx.add(
        new TransactionInstruction({
          programId: SOLANA_MEMO_PROGRAM_ID,
          keys: [{ pubkey: fromPk, isSigner: true, isWritable: false }],
          data: new TextEncoder().encode(memoTag),
        }),
      );
    }
    const { blockhash } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.feePayer = fromPk;

    setBusyStage(`Confirm $${(grossCents / 100).toFixed(2)} USDC transfer in ${walletTitle}…`);
    if (injectedSol?.signAndSendTransaction) {
      const res = await injectedSol.signAndSendTransaction(tx);
      signature = typeof res === "string" ? res : res?.signature || "";
    } else if ((privySol || solanaWallets?.[0]) && signAndSendTransaction) {
      const targetPrivySol = privySol || solanaWallets[0];
      signature = await sendPrivySolanaTransaction({
        signAndSendTransaction,
        transaction: tx,
        wallet: targetPrivySol,
        network: esc.solanaUsdc.network || selectedRail.solanaNetwork,
      });
    } else {
      throw new Error("Connect Phantom, Backpack, Solflare, or a Privy Solana wallet to sign.");
    }
    if (!signature) throw new Error("Wallet transaction was canceled.");

    effectiveRail = "solana_usdc";
    effectiveNetwork = esc.solanaUsdc.network || selectedRail.solanaNetwork;
    effectiveTokenAddress = mint;
    const broadcastTx = {
      requestId,
      signature,
      fromWallet,
      rail: effectiveRail,
      chainId: effectiveChainId,
      network: effectiveNetwork,
      tokenAddress: effectiveTokenAddress,
    };
    onTxBroadcast?.(broadcastTx);

    setBusyStage("Waiting for Solana confirmation…");
    try {
      await waitForSolanaTxConfirmed(conn, signature, 25_000);
    } catch (waitErr) {
      const err = new Error(
        waitErr?.message ||
          "Deposit sent on Solana, but confirmation is taking longer than usual — click retry to verify without sending again.",
      );
      err.pendingFundTx = broadcastTx;
      throw err;
    }
    return verifyStudioBountyDeposit(broadcastTx, { setBusyStage, setUploadPct });
  }
}

/**
 * Creates a draft review request for a studio video campaign.
 */
export async function createStudioReviewRequest({
  videoId,
  goals,
  reviewerTarget,
  reviewMode,
}) {
  const reqRes = await fetch("/api/review-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      videoId,
      goals,
      reviewerTarget,
      templateSlug: "general",
      reviewMode,
      hookSeconds: 10,
    }),
  });
  const reqJson = await reqRes.json().catch(() => ({}));
  if (!reqRes.ok || !reqJson.request?.id) {
    throw new Error(reqJson.error || "Could not create feedback campaign");
  }
  return reqJson.request.id;
}

/**
 * Publishes visibility & access-code settings for a video link and mints the initial code if needed.
 */
export async function publishStudioVideoLink({
  videoId,
  visibility,
  requireAccessCode,
  setBusyStage,
  setUploadPct,
}) {
  const isPublicLink = visibility === "public";
  const codeGated = !isPublicLink && requireAccessCode;
  setBusyStage(isPublicLink ? "Publishing public video link…" : "Creating private video link…");
  setUploadPct(98);

  const pubRes = await fetch(`/api/videos/${encodeURIComponent(videoId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      isPublic: isPublicLink,
      visibility,
      requireAccessCode: codeGated,
    }),
  });
  if (!pubRes.ok) {
    const j = await pubRes.json().catch(() => ({}));
    throw new Error(j.error || "Could not publish video link");
  }

  let initialCodes = [];
  if (codeGated) {
    setBusyStage("Generating one-time access code…");
    const codeRes = await fetch(`/api/videos/${encodeURIComponent(videoId)}/access-codes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ count: 1, label: "First private invite" }),
    });
    const codeJson = await codeRes.json().catch(() => ({}));
    if (codeRes.ok && Array.isArray(codeJson.codes)) initialCodes = codeJson.codes;
  }

  setUploadPct(100);
  return { isPublicLink, codeGated, initialCodes };
}

/**
 * Mints an additional single-use access code for a published private video.
 */
export async function mintStudioAccessCode(videoId) {
  const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}/access-codes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ count: 1, label: "Direct invite" }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(j.codes) || j.codes.length === 0) {
    throw new Error(j.error || "Could not generate access code.");
  }
  return j.codes;
}
