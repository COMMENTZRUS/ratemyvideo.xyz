"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import {
  useSignAndSendTransaction,
  useWallets as useSolanaWallets,
} from "@privy-io/react-auth/solana";
import { reviewRequestThreadTarget, videoThreadTarget } from "@/lib/commentProtocol/target";
import {
  PLATFORM_FEE_BPS,
  computeBountyFeeSplit,
  distributeBountyNetOfFee,
} from "@/lib/rmv/bountyScoring";
import { extractYouTubeVideoId } from "@/lib/videoSource";
import { SiteHeader } from "@/components/SiteHeader";
import { WalletPickerModal } from "@/components/WalletPickerModal";
import {
  DEFAULT_SOLANA_NETWORK,
  RAIL_OPTIONS,
  RULE_OPTIONS,
  SPLIT_OPTIONS,
  titleFromFilename,
} from "@/components/studio/studioConstants";
import {
  createStudioReviewRequest,
  ensureStudioVideo,
  fundStudioBountyOnChain,
  mintStudioAccessCode,
  preconnectChosenWallet,
  publishStudioVideoLink,
  verifyStudioBountyDeposit,
} from "@/components/studio/studioFunding";
import { useStudioAuthAndVideos } from "@/components/studio/useStudioAuthAndVideos";
import { StudioStepVideo } from "@/components/studio/StudioStepVideo";
import { StudioStepBounty } from "@/components/studio/StudioStepBounty";
import { StudioStepShare } from "@/components/studio/StudioStepShare";
import { LatestCutsShowcase, StudioWatchView } from "@/components/studio/StudioWatchView";
import { StudioMyLinksView } from "@/components/studio/StudioMyLinksView";
import styles from "@/app/v2/v2.module.css";

export function V2StudioClient({ hasPrivy = false }) {
  if (!hasPrivy) {
    return (
      <V2StudioInner
        hasPrivy={false}
        privy={null}
        solanaWallets={[]}
        evmWallets={[]}
        signAndSendTransaction={null}
      />
    );
  }
  return <V2PrivyConnected />;
}

function V2PrivyConnected() {
  const privy = usePrivy();
  const { wallets: solanaWallets } = useSolanaWallets();
  const { wallets: evmWallets } = useWallets();
  const { signAndSendTransaction } = useSignAndSendTransaction();
  return (
    <V2StudioInner
      hasPrivy
      privy={privy}
      solanaWallets={solanaWallets}
      evmWallets={evmWallets}
      signAndSendTransaction={signAndSendTransaction}
    />
  );
}

function V2StudioInner({
  hasPrivy,
  privy,
  solanaWallets,
  evmWallets,
  signAndSendTransaction,
}) {
  const fileInputRef = useRef(null);

  // Step 1 video state
  const [step, setStep] = useState(1);
  const [sourceMode, setSourceMode] = useState("file");
  const [file, setFile] = useState(null);
  const [youtubeInput, setYoutubeInput] = useState("");
  const [selectedExistingVideo, setSelectedExistingVideo] = useState(null);
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [reviewMode, setReviewMode] = useState("full");

  // Step 2 bounty & visibility state
  const [visibility, setVisibility] = useState("public");
  const [requireAccessCode, setRequireAccessCode] = useState(true);
  const [bountyDollars, setBountyDollars] = useState(25);
  const [customAmount, setCustomAmount] = useState("");
  const [railId, setRailId] = useState("solana");
  const [ruleId, setRuleId] = useState("top10");
  const [splitMode, setSplitMode] = useState("equal");
  const [generatingCode, setGeneratingCode] = useState(false);

  // Publishing progress & draft funding gate
  const [busyStage, setBusyStage] = useState("");
  const [uploadPct, setUploadPct] = useState(0);
  // Structured draft campaign bound to a specific video + parameters to prevent stale reuse
  const [draftCampaign, setDraftCampaign] = useState(null); // { requestId, videoId, goals, reviewMode, reviewerTarget }
  // Persisted on-chain tx awaiting server verification so retries never double-charge the wallet
  const [pendingFundTx, setPendingFundTx] = useState(null); // { requestId, signature, fromWallet, rail, chainId, network, tokenAddress }
  const [walletPickerOpen, setWalletPickerOpen] = useState(false);
  const [published, setPublished] = useState(null);
  const [bountyRefreshKey, setBountyRefreshKey] = useState(0);
  const draftCampaignRef = useRef(draftCampaign);

  useEffect(() => {
    draftCampaignRef.current = draftCampaign;
  }, [draftCampaign]);

  const clearDraftState = useCallback(() => {
    draftCampaignRef.current = null;
    setDraftCampaign(null);
    setPendingFundTx(null);
  }, []);

  const handleVideoDeletedCleanup = useCallback((videoId) => {
    setSelectedExistingVideo((curr) => (curr?.id === videoId ? null : curr));
    setPublished((curr) => (curr?.video?.id === videoId ? null : curr));
    const currentDraft = draftCampaignRef.current;
    if (currentDraft?.videoId === videoId) {
      draftCampaignRef.current = null;
      setDraftCampaign(null);
      setPendingFundTx((ptx) => (ptx?.requestId === currentDraft.requestId ? null : ptx));
    }
  }, []);

  const auth = useStudioAuthAndVideos({
    hasPrivy,
    privy,
    solanaWallets,
    onVideoDeleted: handleVideoDeletedCleanup,
  });

  const parsedYoutubeId = useMemo(() => extractYouTubeVideoId(youtubeInput), [youtubeInput]);

  function acceptFile(picked) {
    if (!picked) return;
    clearDraftState();
    setSelectedExistingVideo(null);
    setYoutubeInput("");
    setSourceMode("file");
    setFile(picked);
    if (!title.trim()) setTitle(titleFromFilename(picked.name));
  }

  function pickExistingVideo(vid) {
    if (vid?.id !== selectedExistingVideo?.id) {
      clearDraftState();
    }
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
      auth.flash(
        "error",
        sourceMode === "youtube"
          ? "Paste a valid YouTube link (youtube.com/watch, youtu.be, or Shorts)."
          : "Drop or pick a video first.",
      );
      return;
    }
    if (!title.trim()) {
      auth.flash("error", "Give your video a short title.");
      return;
    }
    auth.flash("", "");
    setStep(2);
  }

  async function handlePublish(e) {
    e.preventDefault();
    if (!auth.sessionUser) {
      await auth.handleSignIn();
      return;
    }
    if (!hasVideoReady) {
      auth.flash("error", "Add a video first.");
      setStep(1);
      return;
    }
    if (grossCents > 0 && grossCents < 100) {
      auth.flash("error", "Minimum USDC bounty is $1.00 (or choose Free).");
      return;
    }
    // If an on-chain deposit was already broadcast for this draft, verify it instead of prompting a second transfer
    const hasPendingDepositForDraft = Boolean(
      pendingFundTx?.signature &&
        draftCampaign?.requestId &&
        pendingFundTx.requestId === draftCampaign.requestId &&
        (!selectedExistingVideo?.id || draftCampaign.videoId === selectedExistingVideo.id),
    );
    if (grossCents >= 100 && !hasPendingDepositForDraft) {
      auth.flash("", "");
      setWalletPickerOpen(true);
      return;
    }
    await executePublishFlow(null);
  }

  async function handleWalletChosen(walletKind) {
    setWalletPickerOpen(false);
    auth.flash("", "");
    try {
      const walletChoice = await preconnectChosenWallet(walletKind, setBusyStage);
      await executePublishFlow(walletChoice);
    } catch (err) {
      setBusyStage("");
      auth.flash("error", err?.message || "Wallet connection was canceled.");
    }
  }

  async function executePublishFlow(walletChoice) {
    setBusyStage("Preparing…");
    setUploadPct(0);
    auth.flash("", "");

    try {
      const { video: targetVideo, uploadedNewFile } = await ensureStudioVideo({
        selectedExistingVideo,
        sourceMode,
        parsedYoutubeId,
        file,
        title,
        prompt,
        setBusyStage,
        setUploadPct,
      });
      if (!selectedExistingVideo?.id) {
        setSelectedExistingVideo(targetVideo);
        if (uploadedNewFile) setFile(null);
      }

      const currentGoals = prompt.trim() || selectedRule.label;
      const hasPendingForVideo = Boolean(
        pendingFundTx?.signature &&
          draftCampaign?.requestId &&
          draftCampaign.requestId === pendingFundTx.requestId &&
          draftCampaign.videoId === targetVideo.id,
      );
      const canReuseDraft =
        hasPendingForVideo ||
        Boolean(
          draftCampaign?.requestId &&
            draftCampaign.videoId === targetVideo.id &&
            draftCampaign.goals === currentGoals &&
            draftCampaign.reviewMode === reviewMode &&
            draftCampaign.reviewerTarget === selectedRule.count,
        );

      let requestId = canReuseDraft ? draftCampaign.requestId : "";
      if (!requestId) {
        setPendingFundTx(null);
        setBusyStage("Preparing campaign…");
        setUploadPct(88);
        requestId = await createStudioReviewRequest({
          videoId: targetVideo.id,
          goals: currentGoals,
          reviewerTarget: selectedRule.count,
          reviewMode,
        });
        setDraftCampaign({
          requestId,
          videoId: targetVideo.id,
          goals: currentGoals,
          reviewMode,
          reviewerTarget: selectedRule.count,
        });
      }

      let fundedTxRef = "";
      if (grossCents >= 100) {
        if (hasPendingForVideo) {
          fundedTxRef = await verifyStudioBountyDeposit(pendingFundTx, {
            setBusyStage,
            setUploadPct,
          });
        } else {
          fundedTxRef = await fundStudioBountyOnChain({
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
            pendingFundTx: pendingFundTx?.requestId === requestId ? pendingFundTx : null,
            onTxBroadcast: (tx) => setPendingFundTx(tx),
            setBusyStage,
            setUploadPct,
          });
        }
        setPendingFundTx(null);
      }

      await finalizeAndPublish(targetVideo, requestId, Boolean(grossCents >= 100), fundedTxRef);
    } catch (err) {
      if (err?.pendingFundTx) {
        setPendingFundTx(err.pendingFundTx);
      }
      setBountyRefreshKey((k) => k + 1);
      auth.flash("error", err?.message || "Funding or publishing failed.");
    } finally {
      setBusyStage("");
      setUploadPct(0);
    }
  }

  async function finalizeAndPublish(targetVideo, requestId, isFunded, fundedTxRef = "") {
    if (!targetVideo?.id) {
      throw new Error("Video selection is missing — pick or upload your video again.");
    }
    const { isPublicLink, codeGated, initialCodes } = await publishStudioVideoLink({
      videoId: targetVideo.id,
      visibility,
      requireAccessCode,
      setBusyStage,
      setUploadPct,
    });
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
      videoShareUrl: videoThreadTarget(targetVideo.id).id,
      reviewShareUrl: reviewRequestThreadTarget(requestId).id,
      visibility,
      requireAccessCode: codeGated,
      accessCodes: initialCodes,
      grossCents,
      funded: isFunded,
      fundedTxRef,
      railLabel: selectedRail.label,
      ruleLabel: `${selectedRule.label} · ${selectedSplit.label}`,
    });
    clearDraftState();
    setBountyRefreshKey((k) => k + 1);
    setStep(3);
    auth.flash(
      "ok",
      isFunded
        ? `Prize pool funded ($${(grossCents / 100).toFixed(2)} USDC) & your link is live!`
        : isPublicLink
          ? "Your public video link is live on the site and ready to share!"
          : codeGated
            ? "Your private video link & one-time access code are ready to share!"
            : "Your private direct link is ready to share!",
    );
    void Promise.all([auth.refreshMyVideos(), auth.refreshDiscover()]);
  }

  function startOver() {
    setStep(1);
    setSourceMode("file");
    setFile(null);
    setYoutubeInput("");
    setSelectedExistingVideo(null);
    clearDraftState();
    setTitle("");
    setPrompt("");
    setPublished(null);
    setCustomAmount("");
    setBountyDollars(25);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function mintAdditionalCode() {
    if (!published?.video?.id) return;
    setGeneratingCode(true);
    try {
      const codes = await mintStudioAccessCode(published.video.id);
      setPublished((prev) =>
        prev ? { ...prev, accessCodes: [...codes, ...(prev.accessCodes || [])] } : prev,
      );
      auth.flash("ok", `Generated new one-time code ${codes[0].code}`);
    } catch (err) {
      auth.flash("error", err?.message || "Could not generate access code.");
    } finally {
      setGeneratingCode(false);
    }
  }

  return (
    <main className={styles.shell}>
      <SiteHeader
        activeView={auth.view}
        onSelectView={auth.setView}
        discoverCount={auth.discoverVideos.length}
        sessionUser={auth.sessionUser}
        onSignIn={auth.handleSignIn}
        syncingAuth={auth.syncingAuth}
      />

      {auth.toast.text ? (
        <div
          className={`${styles.toast} ${auth.toast.type === "error" ? styles.toastErr : styles.toastOk}`}
          role={auth.toast.type === "error" ? "alert" : "status"}
        >
          <span>{auth.toast.text}</span>
          <button
            type="button"
            className={styles.toastClose}
            onClick={() => auth.setToast({ type: "", text: "" })}
            aria-label="Dismiss message"
          >
            ×
          </button>
        </div>
      ) : null}

      {auth.view === "post" ? (
        <>
          <section className={styles.heroHead}>
            <h1 className={styles.heroTitle}>Drop a video. Pay for instant feedback.</h1>
            <p className={styles.heroSub}>
              Upload your cut, pick an optional USDC reward for top commenters, and get a clean shareable link with
              comments built right in.
            </p>
          </section>

          <section className={styles.studioCard} aria-label="Create a shareable video link">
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

            {step === 1 ? (
              <StudioStepVideo
                fileInputRef={fileInputRef}
                sourceMode={sourceMode}
                setSourceMode={setSourceMode}
                file={file}
                setFile={setFile}
                youtubeInput={youtubeInput}
                setYoutubeInput={setYoutubeInput}
                parsedYoutubeId={parsedYoutubeId}
                selectedExistingVideo={selectedExistingVideo}
                setSelectedExistingVideo={setSelectedExistingVideo}
                title={title}
                setTitle={setTitle}
                prompt={prompt}
                setPrompt={setPrompt}
                reviewMode={reviewMode}
                setReviewMode={setReviewMode}
                myVideos={auth.myVideos}
                hasVideoReady={hasVideoReady}
                acceptFile={acceptFile}
                pickExistingVideo={pickExistingVideo}
                onVideoSourceReset={clearDraftState}
                onContinue={handleContinueToStep2}
              />
            ) : null}

            {step === 2 ? (
              <>
                {pendingFundTx?.signature && draftCampaign?.requestId === pendingFundTx.requestId ? (
                  <div className={styles.fundBox} style={{ marginBottom: "0.85rem" }}>
                    <p style={{ margin: "0 0 0.5rem", fontSize: "0.84rem", fontWeight: 700, color: "#153a52" }}>
                      Deposit broadcast ({pendingFundTx.signature.slice(0, 10)}…) — verify it without paying twice:
                    </p>
                    <button
                      type="button"
                      className={styles.btnPrimary}
                      disabled={Boolean(busyStage)}
                      onClick={() => void executePublishFlow(null)}
                    >
                      {busyStage || "Retry verification & publish →"}
                    </button>
                  </div>
                ) : null}
                <StudioStepBounty
                  visibility={visibility}
                  setVisibility={setVisibility}
                  requireAccessCode={requireAccessCode}
                  setRequireAccessCode={setRequireAccessCode}
                  bountyDollars={bountyDollars}
                  setBountyDollars={setBountyDollars}
                  customAmount={customAmount}
                  setCustomAmount={setCustomAmount}
                  railId={railId}
                  setRailId={setRailId}
                  ruleId={ruleId}
                  setRuleId={setRuleId}
                  splitMode={splitMode}
                  setSplitMode={setSplitMode}
                  grossCents={grossCents}
                  feeSplit={feeSplit}
                  selectedRail={selectedRail}
                  selectedRule={selectedRule}
                  selectedSplit={selectedSplit}
                  payoutPreview={payoutPreview}
                  busyStage={busyStage}
                  uploadPct={uploadPct}
                  draftRequestId={draftCampaign?.requestId || ""}
                  selectedExistingVideo={selectedExistingVideo}
                  hasPrivy={hasPrivy}
                  bountyRefreshKey={bountyRefreshKey}
                  sessionUser={auth.sessionUser}
                  syncingAuth={auth.syncingAuth}
                  onBack={() => setStep(1)}
                  onSubmit={handlePublish}
                  onDraftFunded={() => {
                    const activeVideo =
                      selectedExistingVideo ||
                      auth.myVideos.find((v) => v.id === draftCampaign?.videoId) ||
                      (draftCampaign?.videoId ? { id: draftCampaign.videoId, title } : null);
                    if (!activeVideo?.id || !draftCampaign?.requestId) {
                      auth.flash("error", "Video draft was cleared — select your video again to finish publishing.");
                      return;
                    }
                    void finalizeAndPublish(activeVideo, draftCampaign.requestId, true).catch((e) =>
                      auth.flash("error", e?.message || "Could not finish publishing."),
                    );
                  }}
                  flash={auth.flash}
                />
              </>
            ) : null}

            {step === 3 && published ? (
              <StudioStepShare
                published={published}
                copiedKey={auth.copiedKey}
                copyText={auth.copyText}
                generatingCode={generatingCode}
                mintAdditionalCode={mintAdditionalCode}
                startOver={startOver}
                hasPrivy={hasPrivy}
                bountyRefreshKey={bountyRefreshKey}
                onBountyFunded={() => setBountyRefreshKey((k) => k + 1)}
                flash={auth.flash}
              />
            ) : null}
          </section>

          <LatestCutsShowcase
            discoverLoading={auth.discoverLoading}
            discoverVideos={auth.discoverVideos}
            copiedKey={auth.copiedKey}
            copyText={auth.copyText}
            openWatchVideo={auth.openWatchVideo}
            onSeeAll={() => auth.setView("watch")}
          />
        </>
      ) : null}

      {auth.view === "watch" ? (
        <StudioWatchView
          activeWatchVideo={auth.activeWatchVideo}
          setActiveWatchVideo={auth.setActiveWatchVideo}
          discoverLoading={auth.discoverLoading}
          discoverVideos={auth.discoverVideos}
          myVideoIdSet={auth.myVideoIdSet}
          confirmDeleteVideoId={auth.confirmDeleteVideoId}
          setConfirmDeleteVideoId={auth.setConfirmDeleteVideoId}
          deletingVideoId={auth.deletingVideoId}
          handleDeleteVideo={auth.handleDeleteVideo}
          copiedKey={auth.copiedKey}
          copyText={auth.copyText}
          openWatchVideo={auth.openWatchVideo}
          onPostNew={() => auth.setView("post")}
        />
      ) : null}

      {auth.view === "mine" ? (
        <StudioMyLinksView
          myVideos={auth.myVideos}
          copiedKey={auth.copiedKey}
          copyText={auth.copyText}
          confirmDeleteVideoId={auth.confirmDeleteVideoId}
          setConfirmDeleteVideoId={auth.setConfirmDeleteVideoId}
          deletingVideoId={auth.deletingVideoId}
          handleDeleteVideo={auth.handleDeleteVideo}
          handleSignOut={auth.handleSignOut}
          onNewVideo={() => {
            startOver();
            auth.setView("post");
          }}
          onUploadFirst={() => auth.setView("post")}
        />
      ) : null}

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
