import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { checkRateLimitAsync } from "@/lib/security/rateLimit";
import { parseJsonBody, rateLimitKey } from "@/lib/api/helpers";
import { DEFAULT_CHAIN_CONFIG, isValidEvmAddress } from "@/lib/revenue/splitter";
import { hasDatabase, sql } from "@/lib/db/client";
import { getStore } from "@/lib/db/memoryStore";

const destinationSchema = z.object({
  destinationType: z.enum(["wallet", "splitter"]),
  address: z.string().trim().refine(isValidEvmAddress, "Valid non-zero EVM address required"),
  chainId: z.coerce
    .number()
    .int()
    .refine((id) => id === 84532 || id === 8453, "Supported chains: Base Sepolia (84532) or Base Mainnet (8453)")
    .default(84532),
  tokenAddress: z
    .string()
    .trim()
    .optional()
    .default("")
    .refine((v) => !v || isValidEvmAddress(v), "Invalid token address"),
  collaborators: z
    .array(
      z.object({
        shareholder: z.string().trim().refine(isValidEvmAddress, "Invalid collaborator address"),
        shares: z.coerce.number().int().nonnegative(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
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
      destination = {
        destinationType: row.destination_type,
        address: row.address,
        chainId: Number(row.chain_id || 84532),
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
    chains: DEFAULT_CHAIN_CONFIG,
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

  const chainDefaults = DEFAULT_CHAIN_CONFIG[data.chainId] || DEFAULT_CHAIN_CONFIG[84532];
  const record = {
    userId: session.userId,
    destinationType: data.destinationType,
    address: data.address.trim(),
    chainId: data.chainId,
    tokenAddress: data.tokenAddress || chainDefaults.usdcAddress,
    collaborators: data.collaborators,
    updatedAt: new Date().toISOString(),
  };

  if (hasDatabase()) {
    await sql(
      `insert into rmv_payout_destinations (user_id, destination_type, address, chain_id, token_address, collaborators, updated_at)
       values ($1,$2,$3,$4,$5,$6::jsonb,now())
       on conflict (user_id) do update set
         destination_type = excluded.destination_type,
         address = excluded.address,
         chain_id = excluded.chain_id,
         token_address = excluded.token_address,
         collaborators = excluded.collaborators,
         updated_at = now()`,
      [
        session.userId,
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
            destinationType: record.destinationType,
            address: record.address,
            chainId: record.chainId,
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
