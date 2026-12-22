"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import { useSendTransaction, useSolanaWallets } from "@privy-io/react-auth/solana";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";
import { put } from "@vercel/blob/client";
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
} from "@/lib/usdc/escrow";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";
import { buildEmbedScriptSnippet } from "@/lib/commentProtocol/embed";
import { clearWebDelegatedSession } from "@/lib/commentProtocol/webSessionKey";
import {
  PLATFORM_FEE_BPS,
  PLATFORM_FEE_PERCENT,
  computeBountyFeeSplit,
  distributeBountyNetOfFee,
} from "@/lib/rmv/bountyScoring";
import { pickPanoramaPlaybackId } from "@/lib/panoramaMarket";
import {
  canonicalYouTubeWatchUrl,
  extractYouTubeVideoId,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
} from "@/lib/videoSource";
import { SolanaFundButton } from "@/components/SolanaFundButton";
import { CommentProtocolEmbed } from "@/components/CommentProtocolEmbed";
import PanoramaCreatorVideo from "@/components/PanoramaCreatorVideo";
import { SiteHeader } from "@/components/SiteHeader";
import { WalletPickerModal, detectSolanaProvider } from "@/components/WalletPickerModal";
import styles from "@/app/v2/v2.module.css";

const AMOUNT_PRESETS = [
  { label: "Free", value: 0 },
  { label: "$10", value: 10 },
  { label: "$25", value: 25, tag: "Popular" },
  { label: "$50", value: 50 },
  { label: "$100", value: 100 },
];

const DEFAULT_SOLANA_NETWORK =
  String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").toLowerCase() === "mainnet-beta"
    ? "mainnet-beta"
    : "devnet";

const RAIL_OPTIONS = [
  { id: "solana", label: "Solana USDC", chainFamily: "solana", solanaNetwork: DEFAULT_SOLANA_NETWORK },
  { id: "base", label: "Base USDC", chainFamily: "evm", evmChainId: 8453 },
  { id: "eth", label: "Ethereum USDC", chainFamily: "evm", evmChainId: 1 },
];

const RULE_OPTIONS = [
  { id: "top10", label: "Top 10", summary: "top 10 commenters", type: "count", count: 10, pct: 100 },
  { id: "top20", label: "Top 20", summary: "top 20 commenters", type: "count", count: 20, pct: 100 },
  { id: "top40", label: "Top 40", summary: "top 40 commenters", type: "count", count: 40, pct: 100 },
  { id: "top100", label: "Top 100", summary: "top 100 commenters", type: "count", count: 100, pct: 100 },
];

const SPLIT_OPTIONS = [
  {
    id: "equal",
    label: "Equal split",
    hint: "Whole top pool gets paid equally",
  },
  {
    id: "weighted",
    label: "Weighted by rank (3× → 1/3×)",
    hint: "#1 gets 3× avg · last in top pool gets 1/3 avg",
  },
];

function titleFromFilename(filename) {
  return String(filename || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
}

function formatSize(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return "";
  return mb < 1 ? `${Math.round(mb * 1024)} KB` : `${mb.toFixed(1)} MB`;
}

async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Could not start session");
  }
}

export function V2StudioClient({ hasPrivy = false }) {
  if (!hasPrivy) {
    return (
      <V2StudioInner
        hasPrivy={false}
        privy={null}
        solanaWallets={[]}
        evmWallets={[]}
        sendSolanaTx={null}
      />
    );
  }
  return <V2PrivyConnected />;
}

function V2PrivyConnected() {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { wallets: evmWallets } = useWallets();
  const { sendTransaction: sendSolanaTx } = useSendTransaction();
  return (
    <V2StudioInner
      hasPrivy
      privy={privy}
      solanaWallets={solanaWallets}
      evmWallets={evmWallets}
      sendSolanaTx={sendSolanaTx}
    />
  );
}

function V2StudioInner({ hasPrivy, privy, solanaWallets, evmWallets, sendSolanaTx }) {
  const fileInputRef = useRef(null);
  const toastTimerRef = useRef(null);
  const autoSyncRef = useRef("");
  const signinPromptedRef = useRef(false);

  // Navigation & feedback
  const [view, setView] = useState("post"); // "post" | "watch" | "mine"
  const [toast, setToast] = useState({ type: "", text: "" });
  const [copiedKey, setCopiedKey] = useState("");

  // Auth & data
  const [sessionUser, setSessionUser] = useState(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [syncingAuth, setSyncingAuth] = useState(false);
  const [myVideos, setMyVideos] = useState([]);
  const [discoverVideos, setDiscoverVideos] = useState([]);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [activeWatchVideo, setActiveWatchVideo] = useState(null);
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState("");
  const [deletingVideoId, setDeletingVideoId] = useState("");

  const myVideoIdSet = useMemo(() => new Set(myVideos.map((v) => v.id)), [myVideos]);

  // 3-step studio state
  const [step, setStep] = useState(1);
  const [sourceMode, setSourceMode] = useState("file"); // "file" | "youtube"
  const [file, setFile] = useState(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState("");
  const [youtubeInput, setYoutubeInput] = useState("");
  const [youtubeAuthor, setYoutubeAuthor] = useState("");
  const [fetchingYtMeta, setFetchingYtMeta] = useState(false);
  const [selectedExistingVideo, setSelectedExistingVideo] = useState(null);
  const [dragging, setDragging] = useState(false);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [reviewMode, setReviewMode] = useState("full"); // "full" | "hook"
  const lastFetchedYtRef = useRef("");

  // Step 2 bounty & visibility state
  const [visibility, setVisibility] = useState("public"); // "public" | "private"
  const [requireAccessCode, setRequireAccessCode] = useState(true);
  const [bountyDollars, setBountyDollars] = useState(25);
  const [customAmount, setCustomAmount] = useState("");
  const [railId, setRailId] = useState("solana");
  const [ruleId, setRuleId] = useState("top10");
  const [splitMode, setSplitMode] = useState("equal"); // "equal" | "weighted"
  const [generatingCode, setGeneratingCode] = useState(false);

  // Publishing progress & draft funding gate
  const [busyStage, setBusyStage] = useState("");
  const [uploadPct, setUploadPct] = useState(0);
  const [draftRequestId, setDraftRequestId] = useState("");
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [published, setPublished] = useState(null);
  const [bountyRefreshKey, setBountyRefreshKey] = useState(0);

  const flash = useCallback((type, text) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast({ type, text });
    if (text) {
      toastTimerRef.current = setTimeout(() => {
        setToast({ type: "", text: "" });
        toastTimerRef.current = null;
      }, 6000);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Manage object URL for instant local preview before uploading
  useEffect(() => {
    if (!file) {
      setLocalPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(file);
    setLocalPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/session", { credentials: "include" });
      if (!res.ok) {
        setSessionUser(null);
        return null;
      }
      const data = await res.json();
      setSessionUser(data.user || null);
      return data.user || null;
    } catch {
      setSessionUser(null);
      return null;
    }
  }, []);

  const refreshDiscover = useCallback(async () => {
    try {
      const res = await fetch("/api/discover/videos");
      if (res.ok) {
        const data = await res.json();
        setDiscoverVideos(data.videos || []);
      }
    } catch {
      // ignore transient errors
    } finally {
      setDiscoverLoading(false);
    }
  }, []);

  const refreshMyVideos = useCallback(async () => {
    try {
      const res = await fetch("/api/videos", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setMyVideos(data.videos || []);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleDeleteVideo = useCallback(
    async (video) => {
      if (!video?.id) return;
      setDeletingVideoId(video.id);
      try {
        const res = await fetch(`/api/videos/${encodeURIComponent(video.id)}`, {
          method: "DELETE",
          credentials: "include",
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(j.error || "Could not delete video.");
        }
        setConfirmDeleteVideoId("");
        setActiveWatchVideo((curr) => (curr?.id === video.id ? null : curr));
        setSelectedExistingVideo((curr) => (curr?.id === video.id ? null : curr));
        setPublished((curr) => (curr?.video?.id === video.id ? null : curr));
        await Promise.all([refreshMyVideos(), refreshDiscover()]);
        flash("ok", `Deleted "${video.title || "video"}".`);
      } catch (err) {
        flash("error", err?.message || "Could not delete video.");
      } finally {
        setDeletingVideoId("");
      }
    },
    [refreshMyVideos, refreshDiscover, flash],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      setSessionLoading(true);
      await Promise.all([loadSession(), refreshDiscover()]);
      if (active) setSessionLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadSession, refreshDiscover]);

  const sessionUserId = sessionUser?.id || "";
  useEffect(() => {
    if (!sessionUserId) return;
    void refreshMyVideos();
  }, [sessionUserId, refreshMyVideos]);

  // Silently sync Privy authentication -> RMV server session
  const privyUserId = privy?.user?.id || "";
  useEffect(() => {
    if (!hasPrivy || !privy || sessionLoading || sessionUserId) return;
    if (!privy.ready || !privy.authenticated || !privyUserId) return;
    if (autoSyncRef.current === privyUserId) return;
    autoSyncRef.current = privyUserId;

    let cancelled = false;
    setSyncingAuth(true);
    (async () => {
      try {
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId,
          email: privy.user?.email?.address || privy.user?.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user?.wallet?.address || "",
          accessToken,
        });
        if (!cancelled) {
          await loadSession();
          flash("ok", "Signed in — you can publish right away.");
        }
      } catch (e) {
        if (!cancelled) {
          flash("error", e?.message || "Could not finish sign-in.");
        }
      } finally {
        if (!cancelled) setSyncingAuth(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasPrivy, privy, sessionLoading, sessionUserId, privyUserId, solanaWallets, loadSession, flash]);

  const handleSignIn = useCallback(async () => {
    if (!hasPrivy || !privy) {
      flash("error", "Sign-in is not configured in this environment.");
      return;
    }
    try {
      if (privy.authenticated && privy.user?.id) {
        autoSyncRef.current = "";
        setSyncingAuth(true);
        const accessToken = (await privy.getAccessToken?.()) || "";
        await createServerSession({
          privyUserId: privy.user.id,
          email: privy.user.email?.address || privy.user.google?.email || "",
          wallet: solanaWallets[0]?.address || privy.user.wallet?.address || "",
          accessToken,
        });
        await loadSession();
        setSyncingAuth(false);
        flash("ok", "Signed in.");
        return;
      }
      await privy.login();
    } catch (e) {
      setSyncingAuth(false);
      flash("error", e?.message || "Sign-in cancelled.");
    }
  }, [hasPrivy, privy, solanaWallets, loadSession, flash]);

  const handleSignOut = useCallback(async () => {
    clearWebDelegatedSession();
    try {
      await fetch("/api/auth/session", { method: "DELETE", credentials: "include" });
      await privy?.logout?.();
    } catch {
      // continue
    }
    autoSyncRef.current = "";
    setSessionUser(null);
    setMyVideos([]);
    flash("ok", "Signed out.");
  }, [privy, flash]);

  const copyText = useCallback(
    async (key, value, label = "Link") => {
      if (!value || typeof navigator === "undefined" || !navigator.clipboard) {
        flash("error", "Clipboard unavailable in this browser.");
        return;
      }
      try {
        await navigator.clipboard.writeText(value);
        setCopiedKey(key);
        flash("ok", `${label} copied.`);
        window.setTimeout(() => {
          setCopiedKey((curr) => (curr === key ? "" : curr));
        }, 1800);
      } catch {
        flash("error", "Could not copy to clipboard.");
      }
    },
    [flash],
  );

  const parsedYoutubeId = useMemo(() => extractYouTubeVideoId(youtubeInput), [youtubeInput]);

  // Auto-fetch YouTube video title when a valid YouTube link is pasted
  useEffect(() => {
    if (!parsedYoutubeId) {
      setYoutubeAuthor("");
      setFetchingYtMeta(false);
      lastFetchedYtRef.current = "";
      return undefined;
    }
    if (lastFetchedYtRef.current === parsedYoutubeId) return undefined;
    lastFetchedYtRef.current = parsedYoutubeId;

    const ac = new AbortController();
    setFetchingYtMeta(true);
    void (async () => {
      try {
        const res = await fetch(
          `/api/videos/youtube-meta?url=${encodeURIComponent(canonicalYouTubeWatchUrl(parsedYoutubeId))}`,
          { signal: ac.signal },
        );
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (ac.signal.aborted || !json?.ok) return;
        if (json.authorName) setYoutubeAuthor(json.authorName);
        if (json.title) {
          setTitle((curr) => (curr.trim() ? curr : json.title));
        }
      } catch {
        // ignore network aborts
      } finally {
        if (!ac.signal.aborted) setFetchingYtMeta(false);
      }
    })();

    return () => ac.abort();
  }, [parsedYoutubeId]);

  function acceptFile(picked) {
    if (!picked) return;
    setSelectedExistingVideo(null);
    setYoutubeInput("");
    setSourceMode("file");
    setFile(picked);
    if (!title.trim()) {
      setTitle(titleFromFilename(picked.name));
    }
  }

  function pickExistingVideo(vid) {
    setFile(null);
    setYoutubeInput("");
    setSelectedExistingVideo(vid);
    setTitle(vid.title || "");
    setPrompt(vid.description || "");
    setStep(2);
  }

  const effectiveDollars = useMemo(() => {
    if (customAmount.trim() !== "") {
      const parsed = Number(customAmount);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
    }
    return Number(bountyDollars) || 0;
  }, [bountyDollars, customAmount]);

  const grossCents = Math.max(0, Math.round(effectiveDollars * 100));
  const feeSplit = computeBountyFeeSplit(grossCents, PLATFORM_FEE_BPS);
  const selectedRail = RAIL_OPTIONS.find((r) => r.id === railId) || RAIL_OPTIONS[0];
  const selectedRule = RULE_OPTIONS.find((r) => r.id === ruleId) || RULE_OPTIONS[0];
  const selectedSplit = SPLIT_OPTIONS.find((s) => s.id === splitMode) || SPLIT_OPTIONS[0];
  const payoutPreview = useMemo(
    () => distributeBountyNetOfFee(grossCents, selectedRule.count, PLATFORM_FEE_BPS, splitMode),
    [grossCents, selectedRule.count, splitMode],
  );

  const hasVideoReady = Boolean(
    selectedExistingVideo?.id || (sourceMode === "youtube" ? parsedYoutubeId : file),
  );

  function handleContinueToStep2(e) {
    e.preventDefault();
    if (!hasVideoReady) {
      flash(
        "error",
        sourceMode === "youtube"
          ? "Paste a valid YouTube link (youtube.com/watch, youtu.be, or Shorts)."
          : "Drop or pick a video first.",
      );
      return;
    }
    if (!title.trim()) {
      flash("error", "Give your video a short title.");
      return;
    }
    flash("", "");
    setStep(2);
  }

  async function handlePublish(e) {
    e.preventDefault();
    if (!sessionUser) {
      await handleSignIn();
      return;
    }
    if (!hasVideoReady) {
      flash("error", "Add a video first.");
      setStep(1);
      return;
    }
    if (grossCents > 0 && grossCents < 100) {
      flash("error", "Minimum USDC bounty is $1.00 (or choose Free).");
      return;
    }

    if (grossCents >= 100) {
      flash("", "");
      setWalletPickerOpen(true);
      return;
    }

    await executePublishFlow(null);
  }

  async function handleWalletChosen(walletKind) {
    setWalletPickerOpen(false);
    flash("", "");

    // Connect external browser wallets synchronously inside the click gesture so popups are never blocked
    let preconnectedProvider = null;
    let preconnectedAddress = "";
    try {
      if (walletKind === "phantom" || walletKind === "backpack" || walletKind === "solflare") {
        const provider = detectSolanaProvider(walletKind);
        if (!provider?.connect) {
          flash("error", `Could not find ${walletKind} browser extension. Make sure it is unlocked and enabled.`);
          return;
        }
        setBusyStage(`Connecting ${walletKind}…`);
        const resp = await provider.connect();
        preconnectedAddress = resp?.publicKey?.toString?.() || provider.publicKey?.toString?.() || "";
        if (!preconnectedAddress) {
          flash("error", `Wallet connection was canceled in ${walletKind}.`);
          setBusyStage("");
          return;
        }
        preconnectedProvider = provider;
      } else if (walletKind === "metamask") {
        if (typeof window === "undefined" || !window.ethereum) {
          flash("error", "No EVM browser wallet detected. Install MetaMask or Rabby and refresh.");
          return;
        }
        setBusyStage("Connecting EVM wallet…");
        const accts = await window.ethereum.request({ method: "eth_requestAccounts" });
        preconnectedAddress = Array.isArray(accts) ? accts[0] || "" : "";
        if (!preconnectedAddress) {
          flash("error", "Wallet connection was canceled.");
          setBusyStage("");
          return;
        }
        preconnectedProvider = window.ethereum;
      }
    } catch (err) {
      setBusyStage("");
      flash("error", err?.message || "Wallet connection was canceled.");
      return;
    }

    await executePublishFlow({ walletKind, preconnectedProvider, preconnectedAddress });
  }

  async function executePublishFlow(walletChoice) {
    setBusyStage("Preparing…");
    setUploadPct(0);
    flash("", "");

    try {
      let targetVideo = selectedExistingVideo;

      // 1. Create video record (YouTube link OR Vercel Blob file upload)
      if (!targetVideo?.id && sourceMode === "youtube" && parsedYoutubeId) {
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
        targetVideo = vJson.video;
        setSelectedExistingVideo(targetVideo);
      } else if (!targetVideo?.id && file) {
        setBusyStage("Uploading video…");
        const signRes = await fetch("/api/uploads/sign", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ filename: file.name, sizeBytes: file.size }),
        });
        const signJson = await signRes.json().catch(() => ({}));
        if (!signRes.ok) throw new Error(signJson.error || "Could not prepare upload");
        if (signJson.provider !== "vercel-blob" || !signJson.clientToken) {
          throw new Error(signJson.note || "Video storage is not configured in this environment.");
        }

        setUploadPct(4);
        const uploaded = await put(signJson.storageKey, file, {
          access: "public",
          token: signJson.clientToken,
          onUploadProgress: (evt) => {
            if (evt?.percentage != null) {
              setUploadPct(Math.min(85, Math.max(5, Math.round(evt.percentage * 0.85))));
            }
          },
        });
        setUploadPct(88);

        setBusyStage("Saving video…");
        const vRes = await fetch("/api/videos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            storageKey: signJson.storageKey,
            blobUrl: uploaded.url,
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
        targetVideo = vJson.video;
        setSelectedExistingVideo(targetVideo);
        setFile(null);
      }

      // 2. Create (or reuse) draft review request — video stays unpublished until funded!
      let requestId = draftRequestId;
      if (!requestId) {
        setBusyStage("Preparing campaign…");
        setUploadPct(88);
        const reqRes = await fetch("/api/review-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            videoId: targetVideo.id,
            goals: prompt.trim() || selectedRule.label,
            reviewerTarget: selectedRule.count,
            templateSlug: "general",
            reviewMode,
            hookSeconds: 10,
          }),
        });
        const reqJson = await reqRes.json().catch(() => ({}));
        if (!reqRes.ok || !reqJson.request?.id) {
          throw new Error(reqJson.error || "Could not create feedback campaign");
        }
        requestId = reqJson.request.id;
        setDraftRequestId(requestId);
      }

      // 3. If a paid USDC prize pool is selected, save bounty terms and FUND ON-CHAIN BEFORE PUBLISHING
      let fundedTxRef = "";
      if (grossCents >= 100) {
        setBusyStage("Locking USDC bounty terms…");
        setUploadPct(92);
        const tokenAddress =
          selectedRail.chainFamily === "evm"
            ? EVM_CHAIN_CONFIG[Number(selectedRail.evmChainId)]?.usdcAddress || ""
            : SOLANA_NETWORK_CONFIG[selectedRail.solanaNetwork]?.usdcMint || "";

        const btyRes = await fetch(
          `/api/review-requests/${encodeURIComponent(requestId)}/bounty`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({
              amountCents: grossCents,
              minTopPercentile: selectedRule.pct,
              asset: "USDC",
              chainFamily: selectedRail.chainFamily,
              network: selectedRail.chainFamily === "solana" ? selectedRail.solanaNetwork : undefined,
              chainId: selectedRail.chainFamily === "evm" ? Number(selectedRail.evmChainId) : undefined,
              tokenAddress,
              termsNote: `${selectedRule.label} · ${selectedSplit.label}`,
              splitMode,
            }),
          },
        );
        if (!btyRes.ok) {
          const j = await btyRes.json().catch(() => ({}));
          throw new Error(j.error || "Could not save USDC bounty terms");
        }

        // Fetch escrow instructions & trigger wallet funding transaction right now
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

        if (esc.bountyStatus !== "funded" && esc.bountyStatus !== "settled") {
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
            const chainCfg = EVM_CHAIN_CONFIG[Number(selectedRail.evmChainId)] || EVM_CHAIN_CONFIG[8453];
            let provider = null;
            if (walletChoice?.walletKind === "metamask" && walletChoice.preconnectedProvider) {
              provider = walletChoice.preconnectedProvider;
              fromWallet = walletChoice.preconnectedAddress;
            } else if (walletChoice?.walletKind === "privy_evm" && evmWallets?.[0]) {
              provider = await evmWallets[0].getEthereumProvider();
              fromWallet = evmWallets[0].address;
            } else if (typeof window !== "undefined" && window.ethereum) {
              provider = window.ethereum;
              const accts = await provider.request({ method: "eth_requestAccounts" });
              fromWallet = Array.isArray(accts) ? accts[0] || "" : "";
            } else if (evmWallets?.[0]) {
              provider = await evmWallets[0].getEthereumProvider();
              fromWallet = evmWallets[0].address;
            }
            if (!provider || !fromWallet) {
              throw new Error(
                "Connect an Ethereum/Base wallet (MetaMask, Rabby, or Privy) to fund your USDC prize pool before publishing.",
              );
            }
            try {
              await provider.request({
                method: "wallet_switchEthereumChain",
                params: [{ chainId: `0x${Number(chainCfg.chainId).toString(16)}` }],
              });
            } catch {
              // Wallet may already be on target chain or prompt directly
            }
            setBusyStage("Confirm USDC transfer in your wallet…");
            const data = encodeErc20TransferCall(esc.evmUsdc.treasuryAddress, microUsdc);
            const txHash = await provider.request({
              method: "eth_sendTransaction",
              params: [{ from: fromWallet, to: chainCfg.usdcAddress, data }],
            });
            if (!txHash) throw new Error("Wallet transaction was canceled.");
            signature = String(txHash);
            effectiveRail = "evm_usdc";
            effectiveChainId = Number(chainCfg.chainId);
            effectiveTokenAddress = chainCfg.usdcAddress;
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
              // Fallback: prefer Phantom/Backpack/Solflare before embedded Privy wallet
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
            const walletTitle =
              walletChoice?.walletKind === "phantom"
                ? "Phantom"
                : walletChoice?.walletKind === "backpack"
                  ? "Backpack"
                  : walletChoice?.walletKind === "solflare"
                    ? "Solflare"
                    : "your wallet";

            setBusyStage(`Checking USDC balance in ${walletTitle}…`);
            const solBalance = await conn.getBalance(fromPk, "confirmed");
            if (solBalance < 15_000) {
              throw new Error(
                `Insufficient SOL for network fees in ${walletTitle} on ${esc.solanaUsdc.network || "Solana"} — add a tiny amount of SOL (0.005 SOL) to cover transaction gas.`,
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

            const destAta = deriveAssociatedTokenAddress(treasury, mint);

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
            const { blockhash } = await conn.getLatestBlockhash("confirmed");
            tx.recentBlockhash = blockhash;
            tx.feePayer = fromPk;

            setBusyStage(`Confirm $${(grossCents / 100).toFixed(2)} USDC transfer in ${walletTitle}…`);
            if (injectedSol?.signAndSendTransaction) {
              const res = await injectedSol.signAndSendTransaction(tx);
              signature = typeof res === "string" ? res : res?.signature || "";
            } else if ((privySol || solanaWallets?.[0]) && sendSolanaTx) {
              const targetPrivySol = privySol || solanaWallets[0];
              const receipt = await sendSolanaTx({
                transaction: tx,
                connection: conn,
                address: targetPrivySol.address,
              });
              signature = typeof receipt === "string" ? receipt : receipt?.signature || "";
            } else {
              throw new Error("Connect Phantom, Backpack, Solflare, or a Privy Solana wallet to sign.");
            }
            if (!signature) throw new Error("Wallet transaction was canceled.");
            setBusyStage("Waiting for Solana confirmation…");
            await waitForSolanaTxConfirmed(conn, signature, 25_000);
            effectiveRail = "solana_usdc";
            effectiveNetwork = esc.solanaUsdc.network || selectedRail.solanaNetwork;
            effectiveTokenAddress = mint;
          }

          setBusyStage("Verifying on-chain USDC deposit…");
          setUploadPct(97);
          const fundRes = await fetch(
            `/api/review-requests/${encodeURIComponent(requestId)}/bounty/fund`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({
                txRef: signature,
                fromWallet,
                rail: effectiveRail,
                chainId: effectiveChainId,
                network: effectiveNetwork,
                tokenAddress: effectiveTokenAddress,
              }),
            },
          );
          const fundJson = await fundRes.json().catch(() => ({}));
          if (!fundRes.ok) {
            throw new Error(
              fundJson.error ||
                "Deposit sent, but on-chain confirmation is still settling — click retry below to verify and publish.",
            );
          }
          fundedTxRef = signature;
        }
      }

      // 4. Prize pool is now funded (or Free) — publish the video link!
      await finalizeAndPublish(targetVideo, requestId, Boolean(grossCents >= 100), fundedTxRef);
    } catch (err) {
      setBountyRefreshKey((k) => k + 1);
      flash("error", err?.message || "Funding or publishing failed.");
    } finally {
      setBusyStage("");
      setUploadPct(0);
    }
  }

  async function finalizeAndPublish(targetVideo, requestId, isFunded, fundedTxRef = "") {
    const isPublicLink = visibility === "public";
    const codeGated = !isPublicLink && requireAccessCode;
    setBusyStage(isPublicLink ? "Publishing public video link…" : "Creating private video link…");
    setUploadPct(98);

    const pubRes = await fetch(`/api/videos/${encodeURIComponent(targetVideo.id)}`, {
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
      const codeRes = await fetch(
        `/api/videos/${encodeURIComponent(targetVideo.id)}/access-codes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ count: 1, label: "First private invite" }),
        },
      );
      const codeJson = await codeRes.json().catch(() => ({}));
      if (codeRes.ok && Array.isArray(codeJson.codes)) {
        initialCodes = codeJson.codes;
      }
    }

    setUploadPct(100);
    const videoShareUrl = videoThreadTarget(targetVideo.id).id;
    const reviewShareUrl = reviewRequestThreadTarget(requestId).id;
    setPublished({
      video: {
        ...targetVideo,
        is_public: isPublicLink,
        isPublic: isPublicLink,
        visibility,
        require_access_code: codeGated,
        requireAccessCode: codeGated,
      },
      requestId,
      videoShareUrl,
      reviewShareUrl,
      visibility,
      requireAccessCode: codeGated,
      accessCodes: initialCodes,
      grossCents,
      funded: isFunded,
      fundedTxRef,
      railLabel: selectedRail.label,
      ruleLabel: `${selectedRule.label} · ${selectedSplit.label}`,
    });
    setDraftRequestId("");
    setBountyRefreshKey((k) => k + 1);
    setStep(3);
    flash(
      "ok",
      isFunded
        ? `Prize pool funded ($${(grossCents / 100).toFixed(2)} USDC) & your link is live!`
        : isPublicLink
          ? "Your public video link is live on the site and ready to share!"
          : codeGated
            ? "Your private video link & one-time access code are ready to share!"
            : "Your private direct link is ready to share!",
    );
    void Promise.all([refreshMyVideos(), refreshDiscover()]);
  }

  function startOver() {
    setStep(1);
    setSourceMode("file");
    setFile(null);
    setYoutubeInput("");
    setYoutubeAuthor("");
    lastFetchedYtRef.current = "";
    setSelectedExistingVideo(null);
    setDraftRequestId("");
    setTitle("");
    setPrompt("");
    setPublished(null);
    setCustomAmount("");
    setBountyDollars(25);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function openWatchVideo(vid) {
    setActiveWatchVideo(vid);
    setView("watch");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function mintAdditionalCode() {
    if (!published?.video?.id) return;
    setGeneratingCode(true);
    try {
      const res = await fetch(
        `/api/videos/${encodeURIComponent(published.video.id)}/access-codes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ count: 1, label: "Direct invite" }),
        },
      );
      const j = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(j.codes) && j.codes.length > 0) {
        setPublished((prev) =>
          prev ? { ...prev, accessCodes: [...j.codes, ...(prev.accessCodes || [])] } : prev,
        );
        flash("ok", `Generated new one-time code ${j.codes[0].code}`);
      } else {
        flash("error", j.error || "Could not generate access code.");
      }
    } catch (err) {
      flash("error", err?.message || "Could not generate access code.");
    } finally {
      setGeneratingCode(false);
    }
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get("view");
    if (requestedView === "watch" || requestedView === "mine" || requestedView === "post") {
      setView(requestedView);
    }
    if (
      params.get("signin") === "1" &&
      !signinPromptedRef.current &&
      hasPrivy &&
      privy?.ready &&
      !privy?.authenticated
    ) {
      signinPromptedRef.current = true;
      privy.login?.();
    }
  }, [hasPrivy, privy]);

  return (
    <main className={styles.shell}>
      <SiteHeader
        activeView={view}
        onSelectView={setView}
        discoverCount={discoverVideos.length}
        myCount={myVideos.length}
        sessionUser={sessionUser}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        syncingAuth={syncingAuth}
      />

      {/* Toast message */}
      {toast.text ? (
        <div
          className={`${styles.toast} ${toast.type === "error" ? styles.toastErr : styles.toastOk}`}
          role={toast.type === "error" ? "alert" : "status"}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            className={styles.toastClose}
            onClick={() => setToast({ type: "", text: "" })}
            aria-label="Dismiss message"
          >
            ×
          </button>
        </div>
      ) : null}

      {/* MODE 1: POST VIDEO */}
      {view === "post" ? (
        <>
          <section className={styles.heroHead}>
            <h1 className={styles.heroTitle}>Drop a video. Pay for instant feedback.</h1>
            <p className={styles.heroSub}>
              Upload your cut, pick an optional USDC reward for top commenters, and get a clean shareable link with
              comments built right in.
            </p>
          </section>

          <section className={styles.studioCard} aria-label="Create a shareable video link">
            {/* 3-Step Indicator */}
            <div className={styles.stepper}>
              <button
                type="button"
                className={`${styles.stepChip} ${step === 1 ? styles.stepChipActive : step > 1 ? styles.stepChipDone : ""}`}
                onClick={() => step !== 3 && setStep(1)}
                disabled={Boolean(busyStage) || step === 3}
              >
                <span className={styles.stepNum}>{step > 1 ? "✓" : "1"}</span>
                <span>Video</span>
              </button>
              <button
                type="button"
                className={`${styles.stepChip} ${step === 2 ? styles.stepChipActive : step > 2 ? styles.stepChipDone : ""}`}
                onClick={() => hasVideoReady && title.trim() && step !== 3 && setStep(2)}
                disabled={!hasVideoReady || !title.trim() || Boolean(busyStage) || step === 3}
              >
                <span className={styles.stepNum}>{step > 2 ? "✓" : "2"}</span>
                <span>Bounty</span>
              </button>
              <button
                type="button"
                className={`${styles.stepChip} ${step === 3 ? styles.stepChipActive : ""}`}
                disabled
              >
                <span className={styles.stepNum}>3</span>
                <span>Share Link</span>
              </button>
            </div>

            {/* STEP 1 */}
            {step === 1 ? (
              <form onSubmit={handleContinueToStep2}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska,.mp4,.webm,.mov,.mkv"
                  style={{ display: "none" }}
                  onChange={(e) => acceptFile(e.target.files?.[0] || null)}
                />

                <div className={styles.sourceTabs} role="tablist" aria-label="Video source">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === "file"}
                    className={`${styles.sourceTab} ${sourceMode === "file" ? styles.sourceTabActive : ""}`}
                    onClick={() => {
                      setSourceMode("file");
                      setSelectedExistingVideo(null);
                    }}
                  >
                    Upload Video File
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={sourceMode === "youtube"}
                    className={`${styles.sourceTab} ${sourceMode === "youtube" ? styles.sourceTabActive : ""}`}
                    onClick={() => {
                      setSourceMode("youtube");
                      setSelectedExistingVideo(null);
                      setFile(null);
                    }}
                  >
                    YouTube Link
                  </button>
                </div>

                {sourceMode === "youtube" ? (
                  <div>
                    <div className={styles.ytInputBox}>
                      <label className={styles.fieldLabel} htmlFor="v2-youtube-url">
                        Paste a YouTube video or Shorts URL
                      </label>
                      <input
                        id="v2-youtube-url"
                        className={styles.input}
                        type="url"
                        inputMode="url"
                        placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                        value={youtubeInput}
                        onChange={(e) => {
                          setSelectedExistingVideo(null);
                          setYoutubeInput(e.target.value);
                        }}
                      />
                      {youtubeInput.trim() && !parsedYoutubeId ? (
                        <p style={{ margin: "0.45rem 0 0", fontSize: "0.8rem", color: "#a11938", fontWeight: 600 }}>
                          Paste a valid youtube.com/watch, youtu.be, or youtube.com/shorts link.
                        </p>
                      ) : fetchingYtMeta ? (
                        <p style={{ margin: "0.45rem 0 0", fontSize: "0.8rem", color: "#3d6278", fontWeight: 600 }}>
                          Fetching video title…
                        </p>
                      ) : parsedYoutubeId ? (
                        <p style={{ margin: "0.45rem 0 0", fontSize: "0.8rem", color: "#0b6b49", fontWeight: 600 }}>
                          ✓ YouTube video detected{youtubeAuthor ? ` · ${youtubeAuthor}` : ""}
                        </p>
                      ) : (
                        <p style={{ margin: "0.45rem 0 0", fontSize: "0.8rem", color: "#527084" }}>
                          No file upload needed — embeds your YouTube video with comments &amp; USDC bounties right
                          below it.
                        </p>
                      )}
                    </div>

                    {parsedYoutubeId ? (
                      <div className={styles.previewBox} style={{ marginTop: "0.85rem", marginBottom: 0 }}>
                        <div className={styles.ytIframeWrap}>
                          <iframe
                            className={styles.ytIframe}
                            src={youtubeEmbedUrl(parsedYoutubeId, { reviewMode, hookSeconds: 10 })}
                            title={title || "YouTube preview"}
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                            referrerPolicy="strict-origin-when-cross-origin"
                            allowFullScreen
                          />
                        </div>
                        <div className={styles.previewBar}>
                          <span className={styles.previewName}>
                            YouTube · {youtubeAuthor || parsedYoutubeId}
                          </span>
                          <button
                            type="button"
                            className={styles.linkBtn}
                            onClick={() => {
                              setYoutubeInput("");
                              setYoutubeAuthor("");
                            }}
                          >
                            Clear link
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : localPreviewUrl || selectedExistingVideo?.blob_url ? (
                  <div className={styles.previewBox}>
                    {extractYouTubeVideoId(selectedExistingVideo?.blob_url) ? (
                      <div className={styles.ytIframeWrap}>
                        <iframe
                          className={styles.ytIframe}
                          src={youtubeEmbedUrl(extractYouTubeVideoId(selectedExistingVideo?.blob_url), {
                            reviewMode,
                            hookSeconds: 10,
                          })}
                          title={selectedExistingVideo?.title || "YouTube preview"}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          referrerPolicy="strict-origin-when-cross-origin"
                          allowFullScreen
                        />
                      </div>
                    ) : (
                      <video
                        className={styles.previewVideo}
                        src={localPreviewUrl || selectedExistingVideo?.blob_url}
                        controls
                        playsInline
                      />
                    )}
                    <div className={styles.previewBar}>
                      <span className={styles.previewName}>
                        {file
                          ? `${file.name} (${formatSize(file.size)})`
                          : selectedExistingVideo?.title || "Selected video"}
                      </span>
                      <button
                        type="button"
                        className={styles.linkBtn}
                        onClick={() => {
                          setFile(null);
                          setSelectedExistingVideo(null);
                          if (fileInputRef.current) fileInputRef.current.value = "";
                          fileInputRef.current?.click();
                        }}
                      >
                        Change video
                      </button>
                    </div>
                  </div>
                ) : (
                  <div
                    role="button"
                    tabIndex={0}
                    className={`${styles.dropzone} ${dragging ? styles.dropzoneActive : ""}`}
                    onClick={() => fileInputRef.current?.click()}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        fileInputRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragging(false);
                      acceptFile(e.dataTransfer?.files?.[0] || null);
                    }}
                  >
                    <div className={styles.dropIcon}>↑</div>
                    <p className={styles.dropTitle}>Drop your video here, or click to browse</p>
                    <p className={styles.dropHint}>MP4, MOV, WebM, or MKV · Instant preview before you publish</p>
                  </div>
                )}

                <div className={styles.fieldGrid}>
                  <div>
                    <label className={styles.fieldLabel} htmlFor="v2-title">
                      Video title
                    </label>
                    <input
                      id="v2-title"
                      className={styles.input}
                      type="text"
                      placeholder="e.g. Product launch cut v3"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={140}
                    />
                  </div>

                  <div>
                    <label className={styles.fieldLabel} htmlFor="v2-prompt">
                      What should people give feedback on? <span style={{ fontWeight: 500, opacity: 0.7 }}>(optional)</span>
                    </label>
                    <input
                      id="v2-prompt"
                      className={styles.input}
                      type="text"
                      placeholder="e.g. Does the opening 5s hook you?"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      maxLength={300}
                    />
                  </div>

                  <div>
                    <span className={styles.fieldLabel}>Review focus</span>
                    <div className={styles.pillRow}>
                      <button
                        type="button"
                        className={`${styles.pill} ${reviewMode === "full" ? styles.pillSelected : ""}`}
                        onClick={() => setReviewMode("full")}
                      >
                        Full video
                      </button>
                      <button
                        type="button"
                        className={`${styles.pill} ${reviewMode === "hook" ? styles.pillSelected : ""}`}
                        onClick={() => setReviewMode("hook")}
                      >
                        First 10s hook
                      </button>
                    </div>
                  </div>
                </div>

                {myVideos.length > 0 && !file ? (
                  <div className={styles.reuseStrip}>
                    <p className={styles.reuseLabel}>Or reuse an uploaded clip</p>
                    <div className={styles.pillRow}>
                      {myVideos.slice(0, 4).map((vid) => (
                        <button
                          key={vid.id}
                          type="button"
                          className={`${styles.pill} ${selectedExistingVideo?.id === vid.id ? styles.pillSelected : ""}`}
                          onClick={() => pickExistingVideo(vid)}
                        >
                          {vid.title}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className={styles.actions}>
                  <span className={styles.actionHint}>
                    No account needed to preview — sign in only when you publish.
                  </span>
                  <button type="submit" className={styles.btnPrimary} disabled={!hasVideoReady || !title.trim()}>
                    Next: Set Bounty →
                  </button>
                </div>
              </form>
            ) : null}

            {/* STEP 2 */}
            {step === 2 ? (
              <form onSubmit={handlePublish}>
                <div className={styles.fieldGrid} style={{ marginTop: 0 }}>
                  <div>
                    <span className={styles.fieldLabel}>Who can find &amp; open this video?</span>
                    <div className={styles.pillRow}>
                      <button
                        type="button"
                        className={`${styles.pill} ${visibility === "public" ? styles.pillSelected : ""}`}
                        onClick={() => setVisibility("public")}
                      >
                        🌐 Public on website
                      </button>
                      <button
                        type="button"
                        className={`${styles.pill} ${visibility === "private" ? styles.pillSelected : ""}`}
                        onClick={() => setVisibility("private")}
                      >
                        🔒 Private direct link
                      </button>
                    </div>
                    <p style={{ margin: "0.4rem 0 0", fontSize: "0.8rem", color: "#4f6d81" }}>
                      {visibility === "public"
                        ? "Displayed on Watch & Comment and Discover so anyone on the site can comment."
                        : "Hidden from the website—only people you share the link with directly can open it."}
                    </p>
                    {visibility === "private" ? (
                      <label
                        style={{
                          marginTop: "0.55rem",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "0.45rem",
                          fontSize: "0.84rem",
                          fontWeight: 700,
                          color: "#123e5c",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={requireAccessCode}
                          onChange={(e) => setRequireAccessCode(e.target.checked)}
                        />
                        🔑 Gate with one-time only access codes (each code works once)
                      </label>
                    ) : null}
                  </div>

                  <div>
                    <span className={styles.fieldLabel}>Commenter reward pool (USDC)</span>
                    <div className={styles.pillRow}>
                      {AMOUNT_PRESETS.map((preset) => {
                        const isSelected = customAmount === "" && bountyDollars === preset.value;
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`${styles.pill} ${isSelected ? styles.pillSelected : ""}`}
                            onClick={() => {
                              setCustomAmount("");
                              setBountyDollars(preset.value);
                            }}
                          >
                            <span>{preset.label}</span>
                            {preset.tag ? <span className={styles.pillTag}>{preset.tag}</span> : null}
                          </button>
                        );
                      })}
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="1"
                        placeholder="Custom $"
                        aria-label="Custom USDC amount"
                        className={`${styles.input} ${styles.customAmountInput}`}
                        value={customAmount}
                        onChange={(e) => setCustomAmount(e.target.value)}
                      />
                    </div>
                  </div>

                  {grossCents > 0 ? (
                    <>
                      <div>
                        <span className={styles.fieldLabel}>Payment rail</span>
                        <div className={styles.pillRow}>
                          {RAIL_OPTIONS.map((rail) => (
                            <button
                              key={rail.id}
                              type="button"
                              className={`${styles.pill} ${railId === rail.id ? styles.pillSelected : ""}`}
                              onClick={() => setRailId(rail.id)}
                            >
                              {rail.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className={styles.fieldLabel}>Who gets paid?</span>
                        <div className={styles.pillRow}>
                          {RULE_OPTIONS.map((rule) => (
                            <button
                              key={rule.id}
                              type="button"
                              className={`${styles.pill} ${ruleId === rule.id ? styles.pillSelected : ""}`}
                              onClick={() => setRuleId(rule.id)}
                            >
                              {rule.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <span className={styles.fieldLabel}>Payout split type</span>
                        <div className={styles.pillRow}>
                          {SPLIT_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`${styles.pill} ${splitMode === opt.id ? styles.pillSelected : ""}`}
                              onClick={() => setSplitMode(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <p style={{ margin: "0.4rem 0 0", fontSize: "0.8rem", color: "#4f6d81" }}>
                          {selectedSplit.hint}
                        </p>
                      </div>
                    </>
                  ) : null}
                </div>

                {/* Live transparent receipt */}
                <div className={styles.receipt}>
                  {grossCents >= 100 ? (
                    <>
                      <span>
                        <strong className={styles.receiptStrong}>
                          ${(feeSplit.netPoolCents / 100).toFixed(2)} USDC
                        </strong>{" "}
                        {splitMode === "weighted" ? (
                          <>
                            weighted across <strong>{selectedRule.summary}</strong>
                            {payoutPreview.shares.length > 0 ? (
                              <>
                                {" "}
                                (<strong>#1 ≈ ${(payoutPreview.topPayoutCents / 100).toFixed(2)}</strong> ·{" "}
                                <strong>
                                  #{selectedRule.count} ≈ ${(payoutPreview.bottomPayoutCents / 100).toFixed(2)}
                                </strong>
                                )
                              </>
                            ) : null}
                          </>
                        ) : (
                          <>
                            split equally across <strong>{selectedRule.summary}</strong>
                            {payoutPreview.shares.length > 0 ? (
                              <>
                                {" "}
                                (<strong>≈ ${(payoutPreview.topPayoutCents / 100).toFixed(2)} each</strong>)
                              </>
                            ) : null}
                          </>
                        )}{" "}
                        · {selectedRail.label}
                      </span>
                      <span style={{ opacity: 0.8 }}>
                        ${(feeSplit.feeCents / 100).toFixed(2)} fee ({PLATFORM_FEE_PERCENT}%)
                      </span>
                    </>
                  ) : (
                    <span>
                      <strong>Free feedback link</strong> — comments are still embedded and you can add a USDC bounty
                      anytime.
                    </span>
                  )}
                </div>

                {busyStage ? (
                  <div className={styles.progressWrap}>
                    <div className={styles.progressTrack}>
                      <div className={styles.progressFill} style={{ width: `${Math.max(8, uploadPct)}%` }} />
                    </div>
                    <p className={styles.progressLabel}>
                      {busyStage} {uploadPct > 0 ? `${uploadPct}%` : ""}
                    </p>
                  </div>
                ) : null}

                {draftRequestId && grossCents >= 100 && selectedExistingVideo && hasPrivy ? (
                  <div className={styles.fundBox} style={{ marginTop: "0.85rem" }}>
                    <p style={{ margin: "0 0 0.5rem", fontSize: "0.84rem", fontWeight: 700, color: "#153a52" }}>
                      Complete USDC funding to publish your video link:
                    </p>
                    <SolanaFundButton
                      requestId={draftRequestId}
                      refreshKey={bountyRefreshKey}
                      onFunded={() => {
                        void finalizeAndPublish(selectedExistingVideo, draftRequestId, true).catch(
                          (e) => flash("error", e?.message || "Could not finish publishing."),
                        );
                      }}
                      flash={flash}
                    />
                  </div>
                ) : null}

                <div className={styles.actions}>
                  <button
                    type="button"
                    className={styles.btnSecondary}
                    onClick={() => setStep(1)}
                    disabled={Boolean(busyStage)}
                  >
                    ← Back
                  </button>
                  <button type="submit" className={styles.btnPrimary} disabled={Boolean(busyStage) || syncingAuth}>
                    {busyStage
                      ? busyStage
                      : !sessionUser
                        ? grossCents >= 100
                          ? `Creator Login & Fund $${(grossCents / 100).toFixed(2)} USDC →`
                          : "Creator Login & Publish →"
                        : grossCents >= 100
                          ? `Fund $${(grossCents / 100).toFixed(2)} USDC & Publish →`
                          : "Publish Free Link →"}
                  </button>
                </div>
              </form>
            ) : null}

            {/* STEP 3 */}
            {step === 3 && published ? (
              <div>
                <div className={styles.shareHero}>
                  <span className={styles.shareBadge}>
                    {published.visibility === "private"
                      ? published.requireAccessCode
                        ? "🔑 Private link · One-time code gated"
                        : "🔒 Private direct link ready"
                      : "✓ Live on website & ready to share"}
                  </span>
                  <h2 className={styles.shareTitle}>{published.video.title}</h2>
                  <p style={{ margin: 0, fontSize: "0.88rem", color: "#4c6a7d" }}>
                    {published.grossCents >= 100
                      ? `$${(published.grossCents / 100).toFixed(2)} ${published.railLabel} · ${published.ruleLabel}`
                      : published.visibility === "private"
                        ? "Hidden from the site — share directly with your private audience"
                        : "Open for feedback with embedded Comment Protocol comments"}
                  </p>
                </div>

                <div className={styles.shareLinkBox}>
                  <span className={styles.shareUrlText}>{published.videoShareUrl}</span>
                  <button
                    type="button"
                    className={`${styles.btnPrimary} ${styles.btnSm}`}
                    onClick={() => copyText("pub-link", published.videoShareUrl, "Share link")}
                  >
                    {copiedKey === "pub-link" ? "Copied ✓" : "Copy link"}
                  </button>
                </div>

                {published.visibility === "private" && published.requireAccessCode ? (
                  <div className={styles.fundBox} style={{ marginBottom: "1rem" }}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                        marginBottom: "0.55rem",
                      }}
                    >
                      <strong style={{ fontSize: "0.86rem", color: "#123b54" }}>
                        🔑 One-time access codes (single-use)
                      </strong>
                      <div className={styles.pillRow}>
                        <button
                          type="button"
                          className={`${styles.btnSecondary} ${styles.btnSm}`}
                          disabled={generatingCode}
                          onClick={mintAdditionalCode}
                        >
                          {generatingCode ? "Generating…" : "+ Another code"}
                        </button>
                        <Link
                          href={`/profile?video=${encodeURIComponent(published.video.id)}`}
                          className={`${styles.btnPrimary} ${styles.btnSm}`}
                        >
                          ✉ Invite via DM
                        </Link>
                      </div>
                    </div>
                    {(published.accessCodes || []).map((c) => {
                      const directUnlock = `${published.videoShareUrl}?code=${encodeURIComponent(c.code)}`;
                      return (
                        <div
                          key={c.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            flexWrap: "wrap",
                            padding: "0.45rem 0.65rem",
                            borderRadius: "0.65rem",
                            background: "rgba(255,255,255,0.88)",
                            marginBottom: "0.4rem",
                          }}
                        >
                          <code style={{ fontWeight: 800, color: "#0b5b91", fontSize: "0.9rem" }}>{c.code}</code>
                          <div className={styles.pillRow}>
                            <button
                              type="button"
                              className={`${styles.btnSecondary} ${styles.btnSm}`}
                              onClick={() => copyText(`pub-code-${c.id}`, c.code, "Access code")}
                            >
                              {copiedKey === `pub-code-${c.id}` ? "Copied ✓" : "Copy code"}
                            </button>
                            <button
                              type="button"
                              className={`${styles.btnPrimary} ${styles.btnSm}`}
                              onClick={() => copyText(`pub-unlock-${c.id}`, directUnlock, "Private invite link")}
                            >
                              {copiedKey === `pub-unlock-${c.id}` ? "Copied ✓" : "Copy unlock link"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : published.visibility === "private" ? (
                  <div className={styles.pillRow} style={{ justifyContent: "center", marginBottom: "0.85rem" }}>
                    <Link
                      href={`/profile?video=${encodeURIComponent(published.video.id)}`}
                      className={`${styles.btnPrimary} ${styles.btnSm}`}
                    >
                      ✉ Invite reviewers via Direct Message
                    </Link>
                  </div>
                ) : null}

                <div className={styles.pillRow} style={{ justifyContent: "center", marginBottom: "1rem" }}>
                  <Link
                    href={`/videos/${encodeURIComponent(published.video.id)}`}
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                  >
                    Open video page ↗
                  </Link>
                  <button
                    type="button"
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                    onClick={() =>
                      copyText(
                        "pub-embed",
                        buildEmbedScriptSnippet({
                          mode: "protocol",
                          targetUrl: published.videoShareUrl,
                          appId: "ratemyvideo",
                        }),
                        "Embed snippet",
                      )
                    }
                  >
                    {copiedKey === "pub-embed" ? "Embed copied ✓" : "Copy embed code"}
                  </button>
                  <button type="button" className={`${styles.btnSecondary} ${styles.btnSm}`} onClick={startOver}>
                    + Post another video
                  </button>
                </div>

                {published.grossCents >= 100 && published.funded ? (
                  <div
                    className={styles.fundBox}
                    style={{
                      background: "rgba(231, 251, 242, 0.92)",
                      borderColor: "rgba(16, 185, 129, 0.35)",
                      color: "#0b5d40",
                      fontWeight: 700,
                      fontSize: "0.86rem",
                    }}
                  >
                    ✓ Prize pool funded on-chain (${(published.grossCents / 100).toFixed(2)}{" "}
                    {published.railLabel}) — locked in escrow and ready for commenters!
                  </div>
                ) : published.grossCents >= 100 && hasPrivy ? (
                  <div className={styles.fundBox}>
                    <p style={{ margin: "0 0 0.6rem", fontSize: "0.84rem", fontWeight: 700, color: "#153a52" }}>
                      Fund your USDC bounty on-chain
                    </p>
                    <SolanaFundButton
                      requestId={published.requestId}
                      refreshKey={bountyRefreshKey}
                      onFunded={() => setBountyRefreshKey((k) => k + 1)}
                      flash={flash}
                    />
                  </div>
                ) : null}

                <div style={{ marginTop: "1rem" }}>
                  <PanoramaCreatorVideo
                    compact
                    panoramaVideoId={pickPanoramaPlaybackId(published.video)}
                    rmvVideoId={published.video.id}
                    fallbackBlobUrl={published.video.blob_url || ""}
                    title={published.video.title}
                  />
                  <div style={{ marginTop: "0.85rem" }}>
                    <CommentProtocolEmbed
                      targetUrl={published.videoShareUrl}
                      shareUrl={published.videoShareUrl}
                      compact
                      minHeight={360}
                      title={`Comments on ${published.video.title}`}
                    />
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* Below-the-fold live community showcase */}
          <section aria-label="Recent videos looking for feedback">
            <div className={styles.sectionBar}>
              <div>
                <h2 className={styles.sectionTitle}>Latest cuts looking for feedback</h2>
                <p className={styles.sectionHint}>Watch, drop honest critiques, and earn USDC bounties.</p>
              </div>
              {discoverVideos.length > 0 ? (
                <button
                  type="button"
                  className={`${styles.btnSecondary} ${styles.btnSm}`}
                  onClick={() => setView("watch")}
                >
                  See all ({discoverVideos.length}) →
                </button>
              ) : null}
            </div>

            {discoverLoading ? (
              <div className={styles.emptyState}>Loading recent videos…</div>
            ) : discoverVideos.length === 0 ? (
              <div className={styles.emptyState}>
                <strong>No public videos yet.</strong> Drop your first cut above to kick things off!
              </div>
            ) : (
              <div className={styles.videoGrid}>
                {discoverVideos.slice(0, 4).map((v) => {
                  const shareUrl = videoThreadTarget(v.id).id;
                  const ytId = extractYouTubeVideoId(v.blob_url);
                  return (
                    <article key={v.id} className={styles.videoCard}>
                      <div className={styles.thumbWrap} onClick={() => openWatchVideo(v)}>
                        {ytId ? (
                          <img className={styles.thumbVideo} src={youtubeThumbnailUrl(ytId)} alt={v.title} />
                        ) : v.blob_url ? (
                          <video className={styles.thumbVideo} src={v.blob_url} muted playsInline preload="metadata" />
                        ) : null}
                        {ytId ? <span className={styles.ytBadge}>YouTube</span> : null}
                        <div className={styles.thumbPlay}>
                          <span className={styles.playCircle} aria-hidden="true">
                            ▶
                          </span>
                        </div>
                      </div>
                      <div className={styles.cardBody}>
                        <h3 className={styles.cardTitle}>{v.title}</h3>
                        {v.creator_handle ? <div className={styles.cardMeta}>by {v.creator_handle}</div> : null}
                        {v.description ? <p className={styles.cardDesc}>{v.description}</p> : null}
                        <div className={styles.cardActions}>
                          <button
                            type="button"
                            className={`${styles.btnPrimary} ${styles.btnSm}`}
                            onClick={() => openWatchVideo(v)}
                          >
                            Watch &amp; comment
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnSecondary} ${styles.btnSm}`}
                            onClick={() => copyText(`card-${v.id}`, shareUrl, "Video link")}
                          >
                            {copiedKey === `card-${v.id}` ? "Copied ✓" : "Copy link"}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* MODE 2: WATCH & RATE */}
      {view === "watch" ? (
        <section>
          {activeWatchVideo ? (
            <div className={styles.theater}>
              <div className={styles.theaterHead}>
                <div>
                  <h2 className={styles.theaterTitle}>{activeWatchVideo.title}</h2>
                  <div className={styles.cardMeta}>
                    {activeWatchVideo.creator_handle ? `by ${activeWatchVideo.creator_handle}` : "Creator cut"}
                  </div>
                  {activeWatchVideo.description ? (
                    <p style={{ margin: "0.45rem 0 0", fontSize: "0.92rem", color: "#2d4c61" }}>
                      {activeWatchVideo.description}
                    </p>
                  ) : null}
                </div>
                <div className={styles.pillRow}>
                  <button
                    type="button"
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                    onClick={() =>
                      copyText(
                        `theater-${activeWatchVideo.id}`,
                        videoThreadTarget(activeWatchVideo.id).id,
                        "Video link",
                      )
                    }
                  >
                    {copiedKey === `theater-${activeWatchVideo.id}` ? "Copied ✓" : "Copy link"}
                  </button>
                  <Link
                    href={`/videos/${encodeURIComponent(activeWatchVideo.id)}`}
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                  >
                    Full page ↗
                  </Link>
                  {myVideoIdSet.has(activeWatchVideo.id) ? (
                    confirmDeleteVideoId === activeWatchVideo.id ? (
                      <>
                        <button
                          type="button"
                          className={`${styles.btnDanger} ${styles.btnSm}`}
                          disabled={deletingVideoId === activeWatchVideo.id}
                          onClick={() => handleDeleteVideo(activeWatchVideo)}
                        >
                          {deletingVideoId === activeWatchVideo.id ? "Deleting…" : "Confirm delete"}
                        </button>
                        <button
                          type="button"
                          className={`${styles.btnSecondary} ${styles.btnSm}`}
                          disabled={deletingVideoId === activeWatchVideo.id}
                          onClick={() => setConfirmDeleteVideoId("")}
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className={`${styles.btnDanger} ${styles.btnSm}`}
                        onClick={() => setConfirmDeleteVideoId(activeWatchVideo.id)}
                      >
                        Delete video
                      </button>
                    )
                  ) : null}
                  <button
                    type="button"
                    className={`${styles.btnSecondary} ${styles.btnSm}`}
                    onClick={() => setActiveWatchVideo(null)}
                  >
                    Close
                  </button>
                </div>
              </div>

              <PanoramaCreatorVideo
                compact
                panoramaVideoId={pickPanoramaPlaybackId(activeWatchVideo)}
                rmvVideoId={activeWatchVideo.id}
                fallbackBlobUrl={activeWatchVideo.blob_url || ""}
                title={activeWatchVideo.title}
              />

              <div style={{ marginTop: "1rem" }}>
                <CommentProtocolEmbed
                  targetUrl={videoThreadTarget(activeWatchVideo.id).id}
                  shareUrl={videoThreadTarget(activeWatchVideo.id).id}
                  minHeight={420}
                  title={`Comments on ${activeWatchVideo.title}`}
                />
              </div>
            </div>
          ) : null}

          <div className={styles.sectionBar}>
            <div>
              <h1 className={styles.sectionTitle} style={{ fontSize: "1.65rem" }}>
                Watch &amp; Comment
              </h1>
              <p className={styles.sectionHint}>Pick any cut to watch and leave feedback right underneath.</p>
            </div>
            <button
              type="button"
              className={`${styles.btnPrimary} ${styles.btnSm}`}
              onClick={() => setView("post")}
            >
              + Post a video
            </button>
          </div>

          {discoverLoading ? (
            <div className={styles.emptyState}>Loading public videos…</div>
          ) : discoverVideos.length === 0 ? (
            <div className={styles.emptyState}>
              <p style={{ margin: "0 0 0.9rem" }}>No public cuts have been shared yet.</p>
              <button type="button" className={styles.btnPrimary} onClick={() => setView("post")}>
                Upload the first video
              </button>
            </div>
          ) : (
            <div className={styles.videoGrid}>
              {discoverVideos.map((v) => {
                const shareUrl = videoThreadTarget(v.id).id;
                const isSelected = activeWatchVideo?.id === v.id;
                const ytId = extractYouTubeVideoId(v.blob_url);
                return (
                  <article key={v.id} className={styles.videoCard}>
                    <div className={styles.thumbWrap} onClick={() => openWatchVideo(v)}>
                      {ytId ? (
                        <img className={styles.thumbVideo} src={youtubeThumbnailUrl(ytId)} alt={v.title} />
                      ) : v.blob_url ? (
                        <video className={styles.thumbVideo} src={v.blob_url} muted playsInline preload="metadata" />
                      ) : null}
                      {ytId ? <span className={styles.ytBadge}>YouTube</span> : null}
                      <div className={styles.thumbPlay}>
                        <span className={styles.playCircle} aria-hidden="true">
                          ▶
                        </span>
                      </div>
                    </div>
                    <div className={styles.cardBody}>
                      <h3 className={styles.cardTitle}>{v.title}</h3>
                      {v.creator_handle ? <div className={styles.cardMeta}>by {v.creator_handle}</div> : null}
                      {v.description ? <p className={styles.cardDesc}>{v.description}</p> : null}
                      <div className={styles.cardActions}>
                        <button
                          type="button"
                          className={`${styles.btnPrimary} ${styles.btnSm}`}
                          onClick={() => openWatchVideo(v)}
                        >
                          {isSelected ? "Watching now" : "Watch & comment"}
                        </button>
                        <button
                          type="button"
                          className={`${styles.btnSecondary} ${styles.btnSm}`}
                          onClick={() => copyText(`watch-${v.id}`, shareUrl, "Video link")}
                        >
                          {copiedKey === `watch-${v.id}` ? "Copied ✓" : "Copy link"}
                        </button>
                        {myVideoIdSet.has(v.id) ? (
                          confirmDeleteVideoId === v.id ? (
                            <>
                              <button
                                type="button"
                                className={`${styles.btnDanger} ${styles.btnSm}`}
                                disabled={deletingVideoId === v.id}
                                onClick={() => handleDeleteVideo(v)}
                              >
                                {deletingVideoId === v.id ? "Deleting…" : "Confirm"}
                              </button>
                              <button
                                type="button"
                                className={`${styles.btnSecondary} ${styles.btnSm}`}
                                disabled={deletingVideoId === v.id}
                                onClick={() => setConfirmDeleteVideoId("")}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={`${styles.btnDanger} ${styles.btnSm}`}
                              onClick={() => setConfirmDeleteVideoId(v.id)}
                            >
                              Delete
                            </button>
                          )
                        ) : null}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : null}

      {/* MODE 3: MY LINKS */}
      {view === "mine" ? (
        <section>
          <div className={styles.sectionBar}>
            <div>
              <h1 className={styles.sectionTitle} style={{ fontSize: "1.65rem" }}>
                My Video Links
              </h1>
              <p className={styles.sectionHint}>Share links, copy embeds, or open advanced studio analytics.</p>
            </div>
            <div className={styles.pillRow}>
              <Link href="/dashboard" className={`${styles.btnSecondary} ${styles.btnSm}`}>
                Dashboard
              </Link>
              <Link href="/profile" className={`${styles.btnSecondary} ${styles.btnSm}`}>
                Profile &amp; DMs
              </Link>
              <button
                type="button"
                className={`${styles.btnSecondary} ${styles.btnSm}`}
                onClick={handleSignOut}
              >
                Sign out
              </button>
              <button
                type="button"
                className={`${styles.btnPrimary} ${styles.btnSm}`}
                onClick={() => {
                  startOver();
                  setView("post");
                }}
              >
                + New video
              </button>
            </div>
          </div>

          <div className={styles.listCard}>
            {myVideos.length === 0 ? (
              <div style={{ textAlign: "center", padding: "1.5rem 0" }}>
                <p style={{ margin: "0 0 0.85rem", color: "#456377" }}>You haven&apos;t uploaded any videos yet.</p>
                <button type="button" className={styles.btnPrimary} onClick={() => setView("post")}>
                  Upload your first video
                </button>
              </div>
            ) : (
              myVideos.map((v) => {
                const isPublic =
                  Boolean(v.is_public || v.isPublic) && (v.visibility || "public") === "public";
                const isCodeGated = !isPublic && Boolean(v.require_access_code || v.requireAccessCode);
                const shareUrl = videoThreadTarget(v.id).id;
                return (
                  <div key={v.id} className={styles.linkRow}>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                        <strong style={{ color: "#0e2536" }}>{v.title}</strong>
                        <span
                          className={`${styles.statusPill} ${isPublic ? styles.statusPublic : styles.statusDraft}`}
                        >
                          {isPublic
                            ? "🌐 Public"
                            : isCodeGated
                              ? "🔑 Private · One-time code"
                              : "🔒 Private link"}
                        </span>
                      </div>
                      {v.description ? (
                        <p style={{ margin: "0.25rem 0 0", fontSize: "0.84rem", color: "#526f82" }}>{v.description}</p>
                      ) : null}
                    </div>
                    <div className={styles.pillRow}>
                      <button
                        type="button"
                        className={`${styles.btnPrimary} ${styles.btnSm}`}
                        onClick={() => copyText(`mine-${v.id}`, shareUrl, "Share link")}
                      >
                        {copiedKey === `mine-${v.id}` ? "Copied ✓" : "Copy link"}
                      </button>
                      <Link
                        href={`/videos/${encodeURIComponent(v.id)}`}
                        className={`${styles.btnSecondary} ${styles.btnSm}`}
                      >
                        {isPublic ? "Open ↗" : "Manage access ↗"}
                      </Link>
                      <Link
                        href={`/profile?video=${encodeURIComponent(v.id)}`}
                        className={`${styles.btnSecondary} ${styles.btnSm}`}
                      >
                        ✉ Invite via DM
                      </Link>
                      {confirmDeleteVideoId === v.id ? (
                        <>
                          <button
                            type="button"
                            className={`${styles.btnDanger} ${styles.btnSm}`}
                            disabled={deletingVideoId === v.id}
                            onClick={() => handleDeleteVideo(v)}
                          >
                            {deletingVideoId === v.id ? "Deleting…" : "Confirm delete"}
                          </button>
                          <button
                            type="button"
                            className={`${styles.btnSecondary} ${styles.btnSm}`}
                            disabled={deletingVideoId === v.id}
                            onClick={() => setConfirmDeleteVideoId("")}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className={`${styles.btnDanger} ${styles.btnSm}`}
                          onClick={() => setConfirmDeleteVideoId(v.id)}
                        >
                          Delete video
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      ) : null}

      {/* Minimal footer */}
      <footer className={styles.v2Footer}>
        <span>ratemyvideo.xyz · Drop a video. Pay for instant feedback.</span>
        <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
          <Link href="/how-it-works">How it Works</Link>
          <Link href="/profile">Profile &amp; DMs</Link>
          <Link href="/dashboard">Advanced Studio</Link>
          <Link href="/discover">Discover</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </div>
      </footer>

      <WalletPickerModal
        open={walletPickerOpen}
        onClose={() => setWalletPickerOpen(false)}
        onSelectWallet={handleWalletChosen}
        chainFamily={selectedRail.chainFamily}
        railLabel={selectedRail.label}
        networkLabel={
          selectedRail.chainFamily === "solana"
            ? DEFAULT_SOLANA_NETWORK === "mainnet-beta"
              ? "Solana Mainnet"
              : "Solana Devnet"
            : selectedRail.evmChainId === 1
              ? "Ethereum Mainnet"
              : "Base Mainnet"
        }
        amountDollars={(grossCents / 100).toFixed(2)}
        privySolAddress={solanaWallets?.[0]?.address || ""}
        privyEvmAddress={evmWallets?.[0]?.address || ""}
        busy={Boolean(busyStage)}
      />
    </main>
  );
}
