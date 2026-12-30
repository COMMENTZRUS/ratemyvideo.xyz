import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import {
  getLatestBountyForRequest,
  fundBountyEscrow,
  isTxRefRecordedForBounty,
  isTxRefUsed,
} from "@/lib/db/settlementRepositories";
import { verifyEscrowFundingTx, centsToLamports } from "@/lib/solana/transfers.js";
import { getSolanaNetwork, parsePublicKey, solanaConfigured } from "@/lib/solana/config.js";
import { isValidEvmAddress } from "@/lib/revenue/splitter.js";
import {
  centsToMicroUsdc,
  getEvmEscrowTreasuryAddress,
  isProductionMainnetMode,
  normalizeTxRef,
  resolveCanonicalEvmUsdcConfig,
  resolveCanonicalSolanaUsdcMint,
  verifyEvmUsdcFundingTx,
  verifySolanaUsdcFundingTx,
} from "@/lib/usdc/escrow.js";

export const maxDuration = 60;

const postSchema = z.object({
  txRef: z.string().trim().min(32).max(255),
  fromWallet: z.string().trim().min(32).max(255),
  // Accepted for client compatibility, but rail/network/tokenAddress are strictly derived from the stored bounty
  rail: z.enum(["solana_usdc", "evm_usdc", "solana_privy"]).optional(),
  chainId: z.coerce.number().int().optional(),
  network: z.enum(["devnet", "mainnet-beta"]).optional(),
  tokenAddress: z.string().trim().max(128).optional().default(""),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_bty_fund", session.userId), 20, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Review request not found" }, { status: 404 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const bounty = await getLatestBountyForRequest(id, session.userId);
  if (!bounty) {
    return NextResponse.json({ error: "Create a bounty first" }, { status: 400 });
  }

  const bountyAsset = String(bounty.asset || "USDC").toUpperCase();
  const bountyChainFamily =
    String(bounty.chain_family || "solana").toLowerCase() === "evm" ? "evm" : "solana";
  const normalizedTxRef = normalizeTxRef(body.txRef, bountyChainFamily);

  // Idempotent 200 OK if Helius webhook (or an earlier retry) already funded this exact bounty with this txRef
  if (bounty.status === "funded") {
    if (await isTxRefRecordedForBounty(bounty.id, normalizedTxRef, bountyChainFamily)) {
      return NextResponse.json({
        ok: true,
        alreadyFunded: true,
        verified: true,
        bountyId: bounty.id,
        amountCents: bounty.amount_cents,
        note: "Escrow was already funded on-chain with this transaction.",
      });
    }
    return NextResponse.json({ error: "Bounty is already funded or settled" }, { status: 409 });
  }

  if (bounty.status !== "listed") {
    return NextResponse.json({ error: "Bounty is already funded or settled" }, { status: 409 });
  }

  // Explicitly block native-SOL rail downgrade on USDC bounties
  if (body.rail === "solana_privy" && bountyAsset !== "SOL") {
    return NextResponse.json(
      { error: "Native SOL funding is not allowed for a USDC bounty" },
      { status: 400 },
    );
  }

  // Strictly derive funding rail from the stored listed bounty (ignoring client overrides)
  const effectiveRail =
    bountyChainFamily === "evm"
      ? "evm_usdc"
      : bountyAsset === "SOL"
        ? "solana_privy"
        : "solana_usdc";

  if (await isTxRefUsed(normalizedTxRef, bountyChainFamily)) {
    return NextResponse.json(
      { error: "Transaction signature has already been used to fund a bounty" },
      { status: 409 },
    );
  }

  if (effectiveRail === "evm_usdc") {
    if (!isValidEvmAddress(body.fromWallet)) {
      return NextResponse.json({ error: "Invalid EVM wallet address" }, { status: 400 });
    }
    if (!getEvmEscrowTreasuryAddress()) {
      return NextResponse.json(
        { error: "Ethereum/Base USDC escrow treasury is not configured on this server" },
        { status: 503 },
      );
    }

    const storedChainId = Number(bounty.chain_id || (isProductionMainnetMode() ? 8453 : 84532));
    const canonicalEvm = resolveCanonicalEvmUsdcConfig(storedChainId);
    if (!canonicalEvm.ok) {
      return NextResponse.json({ error: canonicalEvm.error }, { status: 400 });
    }

    const normalizedFromWallet = body.fromWallet.trim().toLowerCase();
    const minMicroUsdc = centsToMicroUsdc(bounty.amount_cents);
    const verified = await verifyEvmUsdcFundingTx({
      txHash: normalizedTxRef,
      fromWallet: normalizedFromWallet,
      minMicroUsdc,
      chainId: canonicalEvm.chainId,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error || "On-chain EVM USDC verification failed" },
        { status: 400 },
      );
    }

    const result = await fundBountyEscrow({
      creatorUserId: session.userId,
      reviewRequestId: id,
      bountyId: bounty.id,
      expectedAmountCents: bounty.amount_cents,
      rail: "evm_usdc",
      txRef: verified.txHash,
      metadata: {
        fundedVia: "evm_usdc",
        asset: "USDC",
        chainFamily: "evm",
        chainId: verified.chainId,
        tokenAddress: verified.tokenAddress,
        fromWallet: verified.fromWallet || normalizedFromWallet,
        microUsdc: verified.microUsdc,
      },
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({
      ...result,
      verified: true,
      rail: "evm_usdc",
      chainId: verified.chainId,
      microUsdc: verified.microUsdc,
      note: "Escrow funded via verified ERC20 USDC transfer.",
    });
  }

  if (!parsePublicKey(body.fromWallet)) {
    return NextResponse.json({ error: "Invalid Solana wallet address" }, { status: 400 });
  }
  if (!solanaConfigured()) {
    return NextResponse.json({ error: "Solana escrow is not configured on this server" }, { status: 503 });
  }

  const storedSolNetwork =
    bounty.network === "mainnet-beta"
      ? "mainnet-beta"
      : bounty.network || (getSolanaNetwork() === "mainnet-beta" ? "mainnet-beta" : "devnet");
  const canonicalSol = resolveCanonicalSolanaUsdcMint(storedSolNetwork);
  if (!canonicalSol.ok) {
    return NextResponse.json({ error: canonicalSol.error }, { status: 400 });
  }

  if (effectiveRail === "solana_usdc") {
    const minMicroUsdc = centsToMicroUsdc(bounty.amount_cents);
    const verified = await verifySolanaUsdcFundingTx({
      signature: normalizedTxRef,
      fromWallet: body.fromWallet,
      minMicroUsdc,
      network: canonicalSol.network,
    });
    if (!verified.ok) {
      return NextResponse.json(
        { error: verified.error || "On-chain Solana SPL USDC verification failed" },
        { status: 400 },
      );
    }

    const result = await fundBountyEscrow({
      creatorUserId: session.userId,
      reviewRequestId: id,
      bountyId: bounty.id,
      expectedAmountCents: bounty.amount_cents,
      rail: "solana_usdc",
      txRef: verified.signature,
      metadata: {
        fundedVia: "solana_usdc",
        asset: "USDC",
        chainFamily: "solana",
        network: verified.network,
        mintAddress: verified.mintAddress,
        fromWallet: verified.fromWallet || body.fromWallet.trim(),
        microUsdc: verified.microUsdc,
      },
    });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    return NextResponse.json({
      ...result,
      verified: true,
      rail: "solana_usdc",
      microUsdc: verified.microUsdc,
      note: "Escrow funded via verified Solana SPL USDC transfer.",
    });
  }

  // Native SOL funding (strictly permitted only when stored bounty.asset === "SOL")
  const minLamports = centsToLamports(bounty.amount_cents);
  if (minLamports < 1) {
    return NextResponse.json({ error: "Bounty amount is invalid" }, { status: 400 });
  }

  const verified = await verifyEscrowFundingTx({
    signature: normalizedTxRef,
    fromWallet: body.fromWallet,
    minLamports,
    network: canonicalSol.network,
  });
  if (!verified.ok) {
    return NextResponse.json(
      { error: verified.error || "On-chain funding verification failed" },
      { status: 400 },
    );
  }

  const result = await fundBountyEscrow({
    creatorUserId: session.userId,
    reviewRequestId: id,
    bountyId: bounty.id,
    expectedAmountCents: bounty.amount_cents,
    rail: "solana_privy",
    txRef: normalizedTxRef,
    metadata: {
      fundedVia: "solana_privy",
      asset: "SOL",
      chainFamily: "solana",
      network: canonicalSol.network,
      fromWallet: body.fromWallet.trim(),
      lamports: verified.lamports,
    },
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({
    ...result,
    verified: true,
    rail: "solana_privy",
    lamports: verified.lamports,
    note: "Escrow funded via verified Solana transfer to treasury.",
  });
}
