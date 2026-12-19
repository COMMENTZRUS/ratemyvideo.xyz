import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { getReviewRequestById } from "@/lib/db/repositories";
import { createBounty } from "@/lib/db/platformRepositories";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  isValidAddressForFamily,
} from "@/lib/revenue/splitter";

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
    network: z.enum(["devnet", "mainnet-beta"]).optional().default("devnet"),
    chainId: z.coerce.number().int().optional(),
    tokenAddress: z.string().trim().max(128).optional().default(""),
    termsNote: z.string().trim().max(400).optional().default(""),
    splitMode: z.enum(["equal", "weighted"]).optional().default("equal"),
  })
  .superRefine((val, ctx) => {
    if (val.chainFamily === "evm") {
      const cid = Number(val.chainId || 84532);
      if (!SUPPORTED_EVM_CHAINS.includes(cid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["chainId"],
          message: `Supported EVM chains: ${SUPPORTED_EVM_CHAINS.join(", ")}`,
        });
      }
    }
    if (val.tokenAddress && !isValidAddressForFamily(val.chainFamily, val.tokenAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tokenAddress"],
        message: "Invalid USDC token address for selected chain",
      });
    }
  });

export async function POST(req, context) {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!checkRateLimit(rateLimitKey(req, "rmv_bty", session.userId), 30, 60_000)) {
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

  const isEvm = body.chainFamily === "evm";
  const resolvedChainId = isEvm ? Number(body.chainId || 84532) : null;
  const resolvedNetwork = isEvm ? "" : body.network === "mainnet-beta" ? "mainnet-beta" : "devnet";
  const resolvedToken =
    body.tokenAddress ||
    (isEvm
      ? (EVM_CHAIN_CONFIG[resolvedChainId] || EVM_CHAIN_CONFIG[84532]).usdcAddress
      : SOLANA_NETWORK_CONFIG[resolvedNetwork].usdcMint);

  const result = await createBounty({
    creatorUserId: session.userId,
    reviewRequestId: id,
    amountCents: body.amountCents,
    minTopPercentile: body.minTopPercentile,
    asset: body.asset,
    chainFamily: body.chainFamily,
    network: resolvedNetwork,
    chainId: resolvedChainId,
    tokenAddress: resolvedToken,
    termsNote: body.termsNote,
    splitMode: body.splitMode,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result, { status: 201 });
}
