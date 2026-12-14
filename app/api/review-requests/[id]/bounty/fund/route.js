import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import {
  getKycStatus,
  getLatestBountyForRequest,
  fundBountyEscrow,
  isTxRefUsed,
} from "@/lib/db/settlementRepositories";
import { verifyEscrowFundingTx, centsToLamports } from "@/lib/solana/transfers.js";
import { parsePublicKey, solanaConfigured } from "@/lib/solana/config.js";
import { isValidEvmAddress } from "@/lib/revenue/splitter.js";
import {
  centsToMicroUsdc,
  getEvmEscrowTreasuryAddress,
  verifyEvmUsdcFundingTx,
  verifySolanaUsdcFundingTx,
} from "@/lib/usdc/escrow.js";

const postSchema = z.object({
  txRef: z.string().trim().min(32).max(255),
  fromWallet: z.string().trim().min(32).max(255),
  rail: z.enum(["solana_usdc", "evm_usdc", "solana_privy"]).optional(),
  chainId: z.coerce.number().int().optional(),
  network: z.enum(["devnet", "mainnet-beta"]).optional(),
  tokenAddress: z.string().trim().max(128).optional().default(""),
});

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!checkRateLimit(rateLimitKey(req, "rmv_bty_fund", session.userId), 20, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const kyc = await getKycStatus(session.userId);
  if (kyc.status !== "approved") {
    return NextResponse.json({ error: "KYC approval required before funding escrow." }, { status: 403 });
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
  if (bounty.status !== "listed") {
    return NextResponse.json({ error: "Bounty is already funded or settled" }, { status: 409 });
  }
  if (await isTxRefUsed(body.txRef)) {
    return NextResponse.json(
      { error: "Transaction signature has already been used to fund a bounty" },
      { status: 409 },
    );
  }

  const effectiveRail =
    body.rail ||
    (isValidEvmAddress(body.fromWallet)
      ? "evm_usdc"
      : String(bounty.asset || "").toUpperCase() === "SOL"
        ? "solana_privy"
        : "solana_usdc");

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
    const minMicroUsdc = centsToMicroUsdc(bounty.amount_cents);
    const chainId = Number(body.chainId || bounty.chain_id || 84532);
    const verified = await verifyEvmUsdcFundingTx({
      txHash: body.txRef,
      fromWallet: body.fromWallet,
      tokenAddress: body.tokenAddress || bounty.token_address || "",
      minMicroUsdc,
      chainId,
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
      rail: "evm_usdc",
      txRef: body.txRef,
      metadata: {
        fundedVia: "evm_usdc",
        asset: "USDC",
        chainFamily: "evm",
        chainId: verified.chainId,
        tokenAddress: verified.tokenAddress,
        fromWallet: body.fromWallet,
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

  if (effectiveRail === "solana_usdc") {
    const minMicroUsdc = centsToMicroUsdc(bounty.amount_cents);
    const network = body.network || (bounty.network === "mainnet-beta" ? "mainnet-beta" : "devnet");
    const verified = await verifySolanaUsdcFundingTx({
      signature: body.txRef,
      fromWallet: body.fromWallet,
      mintAddress: body.tokenAddress || bounty.token_address || "",
      minMicroUsdc,
      network,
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
      rail: "solana_usdc",
      txRef: body.txRef,
      metadata: {
        fundedVia: "solana_usdc",
        asset: "USDC",
        chainFamily: "solana",
        network: verified.network,
        mintAddress: verified.mintAddress,
        fromWallet: body.fromWallet,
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

  // Legacy native SOL funding fallback
  const minLamports = centsToLamports(bounty.amount_cents);
  if (minLamports < 1) {
    return NextResponse.json({ error: "Bounty amount is invalid" }, { status: 400 });
  }

  const verified = await verifyEscrowFundingTx({
    signature: body.txRef,
    fromWallet: body.fromWallet,
    minLamports,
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
    rail: "solana_privy",
    txRef: body.txRef,
    metadata: {
      fundedVia: "solana_privy",
      asset: "SOL",
      fromWallet: body.fromWallet,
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
