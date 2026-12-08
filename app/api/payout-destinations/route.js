import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import {
  EVM_CHAIN_CONFIG,
  SOLANA_NETWORK_CONFIG,
  isValidAddressForFamily,
} from "@/lib/revenue/splitter";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";

const SUPPORTED_EVM_CHAIN_IDS = Object.keys(EVM_CHAIN_CONFIG).map(Number);

const destinationSchema = z
  .object({
    chainFamily: z.enum(["solana", "evm"]).optional(),
    network: z.enum(["devnet", "mainnet-beta"]).optional(),
    destinationType: z.enum(["wallet", "splitter"]).default("splitter"),
    address: z.string().trim().min(1, "Payout address is required"),
    chainId: z.coerce.number().int().optional(),
    tokenAddress: z.string().trim().optional().default(""),
    collaborators: z
      .array(
        z.object({
          shareholder: z.string().trim().min(1),
          shares: z.coerce.number().int().nonnegative(),
        }),
      )
      .max(100)
      .optional()
      .default([]),
  })
  .superRefine((val, ctx) => {
    const family =
      val.chainFamily || (val.chainId || /^0x/i.test(val.address) ? "evm" : "solana");

    if (!isValidAddressForFamily(family, val.address)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["address"],
        message:
          family === "solana"
            ? "Valid Solana base58 public key required"
            : "Valid non-zero EVM address required",
      });
    }

    if (family === "evm") {
      const cid = Number(val.chainId || 84532);
      if (!SUPPORTED_EVM_CHAIN_IDS.includes(cid)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["chainId"],
          message: `Supported EVM chains: ${SUPPORTED_EVM_CHAIN_IDS.join(", ")}`,
        });
      }
    }

    if (val.tokenAddress && !isValidAddressForFamily(family, val.tokenAddress)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tokenAddress"],
        message:
          family === "solana" ? "Invalid SPL USDC mint address" : "Invalid ERC20 token address",
      });
    }

    for (let i = 0; i < val.collaborators.length; i += 1) {
      if (!isValidAddressForFamily(family, val.collaborators[i].shareholder)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["collaborators", i, "shareholder"],
          message: `Invalid collaborator ${family === "solana" ? "Solana" : "EVM"} address`,
        });
      }
    }
  });

function getPayoutsServiceConfig() {
  return {
    baseUrl: String(process.env.STREAMY_PAYOUTS_API_URL || "").trim().replace(/\/+$/, ""),
    apiKey: String(process.env.STREAMY_SERVICE_API_KEY || "").trim(),
  };
}

export async function GET(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_split_get", session.userId),
    120,
    60_000,
  );
  if (!allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

  let destination = null;
  if (hasDatabase()) {
    const res = await sql(
      "select * from rmv_payout_destinations where user_id = $1 limit 1",
      [session.userId],
    );
    const row = res.rows[0];
    if (row) {
      const chainFamily =
        row.chain_family === "solana" || row.chain_family === "evm"
          ? row.chain_family
          : /^0x/i.test(String(row.address || ""))
            ? "evm"
            : "solana";
      destination = {
        chainFamily,
        network:
          chainFamily === "solana"
            ? row.network === "mainnet-beta"
              ? "mainnet-beta"
              : "devnet"
            : "",
        destinationType: row.destination_type,
        address: row.address,
        chainId: chainFamily === "evm" ? Number(row.chain_id || 84532) : null,
        tokenAddress: row.token_address,
        collaborators: Array.isArray(row.collaborators) ? row.collaborators : [],
        updatedAt: row.updated_at,
      };
    }
  } else {
    destination =
      (getStore().payoutDestinations || []).find((d) => d.userId === session.userId) || null;
  }

  return NextResponse.json({
    ok: true,
    destination,
    chains: EVM_CHAIN_CONFIG,
    solanaNetworks: SOLANA_NETWORK_CONFIG,
  });
}

export async function POST(req) {
  const session = await getSession();
  if (!session?.userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const allowed = await checkRateLimitAsync(
    rateLimitKey(req, "rmv_split_post", session.userId),
    40,
    60_000,
  );
  if (!allowed) return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });

  const parsed = await parseJsonBody(req, destinationSchema);
  if (!parsed.ok) return parsed.response;
  const data = parsed.data;

  const chainFamily =
    data.chainFamily || (data.chainId || /^0x/i.test(data.address) ? "evm" : "solana");
  const isSolana = chainFamily === "solana";
  const network = isSolana
    ? data.network === "mainnet-beta"
      ? "mainnet-beta"
      : "devnet"
    : "";
  const chainId = isSolana ? null : Number(data.chainId || 84532);
  const defaultToken = isSolana
    ? SOLANA_NETWORK_CONFIG[network].usdcMint
    : (EVM_CHAIN_CONFIG[chainId] || EVM_CHAIN_CONFIG[84532]).usdcAddress;

  const record = {
    userId: session.userId,
    chainFamily,
    network,
    destinationType: data.destinationType,
    address: data.address.trim(),
    chainId,
    tokenAddress: data.tokenAddress || defaultToken,
    collaborators: data.collaborators,
    updatedAt: new Date().toISOString(),
  };

  if (hasDatabase()) {
    await sql(
      `insert into rmv_payout_destinations
         (user_id, chain_family, network, destination_type, address, chain_id, token_address, collaborators, updated_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,now())
       on conflict (user_id) do update set
         chain_family = excluded.chain_family,
         network = excluded.network,
         destination_type = excluded.destination_type,
         address = excluded.address,
         chain_id = excluded.chain_id,
         token_address = excluded.token_address,
         collaborators = excluded.collaborators,
         updated_at = now()`,
      [
        session.userId,
        record.chainFamily,
        record.network,
        record.destinationType,
        record.address,
        record.chainId,
        record.tokenAddress,
        JSON.stringify(record.collaborators),
      ],
    );
  } else {
    const db = getStore();
    if (!db.payoutDestinations) db.payoutDestinations = [];
    const ex = db.payoutDestinations.find((d) => d.userId === session.userId);
    if (ex) Object.assign(ex, record);
    else db.payoutDestinations.push(record);
  }

  // Optional sync to shared Streamy Payouts service when configured
  const { baseUrl, apiKey } = getPayoutsServiceConfig();
  let syncedToPayouts = false;
  if (baseUrl) {
    try {
      const res = await fetch(
        `${baseUrl}/channels/${encodeURIComponent(`rmv_${session.userId}`)}/payout-destination`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            ...(apiKey ? { "x-streamy-key": apiKey } : {}),
          },
          signal: AbortSignal.timeout(8_000),
          body: JSON.stringify({
            chainFamily: record.chainFamily,
            network: record.network || undefined,
            destinationType: record.destinationType,
            address: record.address,
            chainId: record.chainId ?? undefined,
            tokenAddress: record.tokenAddress,
            collaborators: record.collaborators,
          }),
        },
      );
      syncedToPayouts = res.ok;
    } catch {
      syncedToPayouts = false;
    }
  }

  return NextResponse.json({ ok: true, destination: record, syncedToPayouts });
}
