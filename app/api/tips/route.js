import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getPublicSolanaRpcUrl, getSolanaNetwork } from "@/lib/solana/config";
import {
  centsToMicroUsdc,
  getSolanaUsdcMint,
  isProductionMainnetMode,
  normalizeTxRef,
  resolveCanonicalEvmUsdcConfig,
  resolveCanonicalSolanaUsdcMint,
  verifyEvmUsdcFundingTx,
  verifySolanaUsdcFundingTx,
} from "@/lib/usdc/escrow";
import { EVM_CHAIN_CONFIG } from "@/lib/revenue/splitter";
import {
  getTipSummary,
  recordUsdcTip,
  resolveRecipientTipWallets,
  verifyTipTargetOwnership,
} from "@/lib/db/tipRepositories";
import { isTxRefUsed } from "@/lib/db/settlementRepositories";

export const maxDuration = 60;

const postSchema = z.object({
  toUserId: z.string().trim().min(1, "Recipient is required").max(64),
  videoId: z.string().trim().max(64).optional().default(""),
  reviewId: z.string().trim().max(64).optional().default(""),
  amountCents: z.number().int().min(10).max(100_000_00),
  chainFamily: z.enum(["solana", "evm"]),
  network: z.string().trim().max(32).optional().default(""),
  chainId: z.number().int().optional().nullable(),
  fromWallet: z.string().trim().min(20, "Sender wallet address is required").max(128),
  toWallet: z.string().trim().min(20).max(128),
  txRef: z.string().trim().min(10).max(140),
  note: z.string().trim().max(280).optional().default(""),
});

export async function GET(req) {
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_tips_get"), 120, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { searchParams } = new URL(req.url);
  const recipientUserId = (searchParams.get("recipientUserId") || "").trim();
  const videoId = (searchParams.get("videoId") || "").trim();
  const reviewId = (searchParams.get("reviewId") || "").trim();

  const [wallets, summary] = await Promise.all([
    recipientUserId ? resolveRecipientTipWallets(recipientUserId) : { solanaWallet: "", evmWallet: "" },
    getTipSummary({ videoId, reviewId, toUserId: !videoId && !reviewId ? recipientUserId : "" }),
  ]);

  const solNet = getSolanaNetwork();
  const canonicalSol = resolveCanonicalSolanaUsdcMint(solNet);
  const effectiveSolNet = canonicalSol.ok ? canonicalSol.network : solNet;
  const effectiveSolMint = canonicalSol.ok ? canonicalSol.usdcMint : getSolanaUsdcMint(solNet);
  const mainnetOnly = isProductionMainnetMode();
  const evmRails = mainnetOnly
    ? {
        base: EVM_CHAIN_CONFIG[8453],
        ethereum: EVM_CHAIN_CONFIG[1],
      }
    : {
        base: EVM_CHAIN_CONFIG[8453],
        ethereum: EVM_CHAIN_CONFIG[1],
        baseSepolia: EVM_CHAIN_CONFIG[84532],
      };

  return NextResponse.json({
    wallets,
    summary,
    rails: {
      solana: {
        network: effectiveSolNet,
        rpcUrl: getPublicSolanaRpcUrl(),
        usdcMint: effectiveSolMint,
      },
      evm: evmRails,
    },
  });
}

export async function POST(req) {
  const session = await getSession();
  const authenticatedUserId = session?.userId ? String(session.userId) : "";
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_tips_post", authenticatedUserId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (authenticatedUserId && authenticatedUserId === body.toUserId) {
    return NextResponse.json({ error: "You cannot tip your own account." }, { status: 400 });
  }

  // Verify referenced video/review actually exists and belongs to toUserId
  if (body.videoId || body.reviewId) {
    const ownership = await verifyTipTargetOwnership({
      videoId: body.videoId,
      reviewId: body.reviewId,
      toUserId: body.toUserId,
    });
    if (!ownership.ok) {
      return NextResponse.json({ error: ownership.error }, { status: ownership.status || 400 });
    }
  }

  // Ensure toWallet matches the recipient's registered claimable wallet
  const wallets = await resolveRecipientTipWallets(body.toUserId);
  const expectedWallet =
    body.chainFamily === "solana" ? wallets.solanaWallet : wallets.evmWallet;
  const walletMatches =
    body.chainFamily === "solana"
      ? Boolean(expectedWallet && expectedWallet === body.toWallet.trim())
      : Boolean(expectedWallet && expectedWallet.toLowerCase() === body.toWallet.trim().toLowerCase());
  if (!walletMatches) {
    return NextResponse.json(
      { error: "Destination wallet does not match the recipient's configured payout address." },
      { status: 400 },
    );
  }

  // Block self-tips by wallet address even for unauthenticated tippers
  if (body.fromWallet.trim().toLowerCase() === expectedWallet.toLowerCase()) {
    return NextResponse.json({ error: "You cannot tip your own wallet." }, { status: 400 });
  }

  const minMicroUsdc = centsToMicroUsdc(body.amountCents);
  const normalizedTxRef = normalizeTxRef(body.txRef, body.chainFamily);

  // Pre-check replay BEFORE making expensive upstream RPC verification calls
  if (await isTxRefUsed(normalizedTxRef, body.chainFamily)) {
    return NextResponse.json(
      { error: "This transaction has already been recorded." },
      { status: 409 },
    );
  }

  let verifiedTxRef = normalizedTxRef;
  let verifiedFromWallet = body.fromWallet.trim();
  let resolvedNetwork = "";
  let resolvedChainId = null;

  if (body.chainFamily === "solana") {
    const requestedNet = body.network || (getSolanaNetwork() === "mainnet-beta" ? "mainnet-beta" : "devnet");
    const canonicalSol = resolveCanonicalSolanaUsdcMint(requestedNet);
    if (!canonicalSol.ok) {
      return NextResponse.json({ error: canonicalSol.error }, { status: 400 });
    }
    const verified = await verifySolanaUsdcFundingTx({
      signature: normalizedTxRef,
      fromWallet: body.fromWallet,
      toTreasury: expectedWallet,
      minMicroUsdc,
      network: canonicalSol.network,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error || "On-chain Solana USDC tip verification failed." },
        { status: 400 },
      );
    }
    verifiedTxRef = verified.signature;
    verifiedFromWallet = verified.fromWallet || body.fromWallet.trim();
    resolvedNetwork = verified.network;
    resolvedChainId = null;
  } else {
    const targetChainId = Number(body.chainId || (isProductionMainnetMode() ? 8453 : 84532));
    const canonicalEvm = resolveCanonicalEvmUsdcConfig(targetChainId);
    if (!canonicalEvm.ok) {
      return NextResponse.json({ error: canonicalEvm.error }, { status: 400 });
    }
    const verified = await verifyEvmUsdcFundingTx({
      txHash: normalizedTxRef,
      fromWallet: body.fromWallet,
      toTreasury: expectedWallet,
      minMicroUsdc,
      chainId: canonicalEvm.chainId,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error || "On-chain EVM USDC tip verification failed." },
        { status: 400 },
      );
    }
    verifiedTxRef = verified.txHash;
    verifiedFromWallet = verified.fromWallet || body.fromWallet.trim().toLowerCase();
    resolvedNetwork = "";
    resolvedChainId = verified.chainId;
  }

  const result = await recordUsdcTip({
    // Strictly bind fromUserId to the authenticated server session (never client-supplied)
    fromUserId: authenticatedUserId,
    toUserId: body.toUserId,
    videoId: body.videoId,
    reviewId: body.reviewId,
    amountCents: body.amountCents,
    chainFamily: body.chainFamily,
    network: resolvedNetwork,
    chainId: resolvedChainId,
    fromWallet: verifiedFromWallet,
    toWallet: expectedWallet,
    txRef: verifiedTxRef,
    note: body.note,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
