import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import { createBounty } from "@/lib/db/platformRepositories";
import { getLatestBountyForRequest } from "@/lib/db/settlementRepositories";
import { EVM_CHAIN_CONFIG } from "@/lib/revenue/splitter";
import { getSolanaNetwork } from "@/lib/solana/config";
import {
  isProductionMainnetMode,
  resolveCanonicalEvmUsdcConfig,
  resolveCanonicalSolanaUsdcMint,
} from "@/lib/usdc/escrow";

const SUPPORTED_EVM_CHAINS = Object.keys(EVM_CHAIN_CONFIG).map(Number);

const postSchema = z
  .object({
    amountCents: z.coerce
      .number()
      .int()
      .min(100, "Minimum bounty is $1.00 (100 cents)")
      .max(1_000_000_000),
    minTopPercentile: z.coerce.number().int().min(1).max(100).optional().default(20),
    asset: z.enum(["USDC", "SOL"]).optional().default("USDC"),
    chainFamily: z.enum(["solana", "evm"]).optional().default("solana"),
    network: z.enum(["devnet", "mainnet-beta"]).optional(),
    chainId: z.coerce.number().int().optional(),
    // Accepted for backward compatibility with older clients, but always ignored server-side
    tokenAddress: z.string().trim().max(128).optional().default(""),
    termsNote: z.string().trim().max(400).optional().default(""),
    splitMode: z.enum(["equal", "weighted"]).optional().default("equal"),
  })
  .superRefine((val, ctx) => {
    if (val.chainFamily === "evm" && val.chainId !== undefined) {
      const cid = Number(val.chainId);
      if (!SUPPORTED_EVM_CHAINS.includes(cid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["chainId"],
          message: `Supported EVM chains: ${SUPPORTED_EVM_CHAINS.join(", ")}`,
        });
      }
    }
  });

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!(await checkRateLimitAsync(rateLimitKey(req, "rmv_bty", session.userId), 30, 60_000))) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }
  const { id } = await context.params;
  const request = await getReviewRequestById(id);
  if (!request || (request.user_id || request.userId) !== session.userId) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const parsed = await parseJsonBody(req, postSchema);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  // Prevent stacking multiple listed/active bounties on the same review request (TOCTOU protection)
  const existingBounty = await getLatestBountyForRequest(id);
  if (existingBounty) {
    const st = String(existingBounty.status || "").toLowerCase();
    if (st === "listed") {
      return NextResponse.json(
        { error: "This request already has an active listed bounty awaiting funding." },
        { status: 409 },
      );
    }
    if (["funded", "settling", "settlement_partial", "settled"].includes(st)) {
      return NextResponse.json(
        { error: "This request already has a funded or settled bounty." },
        { status: 409 },
      );
    }
  }

  const isEvm = body.chainFamily === "evm";
  let resolvedChainId = null;
  let resolvedNetwork = "";
  let resolvedToken = "";

  if (isEvm) {
    const defaultChainId = isProductionMainnetMode() ? 8453 : 84532;
    const canonicalEvm = resolveCanonicalEvmUsdcConfig(body.chainId || defaultChainId);
    if (!canonicalEvm.ok) {
      return NextResponse.json({ error: canonicalEvm.error }, { status: 400 });
    }
    resolvedChainId = canonicalEvm.chainId;
    resolvedNetwork = "";
    resolvedToken = canonicalEvm.usdcAddress;
  } else {
    const defaultSolNet = getSolanaNetwork() === "mainnet-beta" ? "mainnet-beta" : "devnet";
    const canonicalSol = resolveCanonicalSolanaUsdcMint(body.network || defaultSolNet);
    if (!canonicalSol.ok) {
      return NextResponse.json({ error: canonicalSol.error }, { status: 400 });
    }
    resolvedChainId = null;
    resolvedNetwork = canonicalSol.network;
    resolvedToken = body.asset === "SOL" ? "" : canonicalSol.usdcMint;
  }

  let result;
  try {
    result = await createBounty({
      creatorUserId: session.userId,
      reviewRequestId: id,
      amountCents: body.amountCents,
      minTopPercentile: body.minTopPercentile,
      asset: isEvm ? "USDC" : body.asset,
      chainFamily: body.chainFamily,
      network: resolvedNetwork,
      chainId: resolvedChainId,
      tokenAddress: resolvedToken,
      termsNote: body.termsNote,
      splitMode: body.splitMode,
    });
  } catch (err) {
    if (err?.code === "23505") {
      return NextResponse.json(
        { error: "This request already has an active bounty." },
        { status: 409 },
      );
    }
    throw err;
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
