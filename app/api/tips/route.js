import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getPublicSolanaRpcUrl, getSolanaNetwork } from "@/lib/solana/config";
import { getSolanaUsdcMint } from "@/lib/usdc/escrow";
import { EVM_CHAIN_CONFIG } from "@/lib/revenue/splitter";
import {
  getTipSummary,
  recordUsdcTip,
  resolveRecipientTipWallets,
} from "@/lib/db/tipRepositories";

const postSchema = z.object({
  toUserId: z.string().trim().min(1, "Recipient is required").max(64),
  videoId: z.string().trim().max(64).optional().default(""),
  reviewId: z.string().trim().max(64).optional().default(""),
  amountCents: z.number().int().min(10).max(100_000_00),
  chainFamily: z.enum(["solana", "evm"]),
  network: z.string().trim().max(32).optional().default(""),
  chainId: z.number().int().optional().nullable(),
  fromWallet: z.string().trim().max(128).optional().default(""),
  toWallet: z.string().trim().min(20).max(128),
  txRef: z.string().trim().min(10).max(140),
  note: z.string().trim().max(280).optional().default(""),
});

export async function GET(req) {
  if (!checkRateLimit(rateLimitKey(req, "rmv_tips_get"), 120, 60_000)) {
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
  return NextResponse.json({
    wallets,
    summary,
    rails: {
      solana: {
        network: solNet,
        rpcUrl: getPublicSolanaRpcUrl(),
        usdcMint: getSolanaUsdcMint(solNet),
      },
      evm: {
        base: EVM_CHAIN_CONFIG[8453],
        ethereum: EVM_CHAIN_CONFIG[1],
        baseSepolia: EVM_CHAIN_CONFIG[84532],
      },
    },
  });
}

export async function POST(req) {
  const session = await getSession();
  if (!checkRateLimit(rateLimitKey(req, "rmv_tips_post", session?.userId || ""), 30, 60_000)) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  // Ensure toWallet matches the recipient's registered claimable wallet
  const wallets = await resolveRecipientTipWallets(body.toUserId);
  const expectedWallet =
    body.chainFamily === "solana" ? wallets.solanaWallet : wallets.evmWallet;
  if (!expectedWallet || expectedWallet.toLowerCase() !== body.toWallet.toLowerCase()) {
    return NextResponse.json(
      { error: "Destination wallet does not match the recipient's configured payout address." },
      { status: 400 },
    );
  }

  const result = await recordUsdcTip({
    fromUserId: session?.userId || "",
    toUserId: body.toUserId,
    videoId: body.videoId,
    reviewId: body.reviewId,
    amountCents: body.amountCents,
    chainFamily: body.chainFamily,
    network: body.network,
    chainId: body.chainId,
    fromWallet: body.fromWallet,
    toWallet: expectedWallet,
    txRef: body.txRef,
    note: body.note,
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
