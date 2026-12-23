export const AMOUNT_PRESETS = [
  { label: "Free", value: 0 },
  { label: "$10", value: 10 },
  { label: "$25", value: 25, tag: "Popular" },
  { label: "$50", value: 50 },
  { label: "$100", value: 100 },
];

export const DEFAULT_SOLANA_NETWORK = ["mainnet", "mainnet-beta"].includes(
  String(process.env.NEXT_PUBLIC_SOLANA_NETWORK || "").trim().toLowerCase(),
)
  ? "mainnet-beta"
  : "devnet";

export const RAIL_OPTIONS = [
  { id: "solana", label: "Solana USDC", chainFamily: "solana", solanaNetwork: DEFAULT_SOLANA_NETWORK },
  { id: "base", label: "Base USDC", chainFamily: "evm", evmChainId: 8453 },
  { id: "eth", label: "Ethereum USDC", chainFamily: "evm", evmChainId: 1 },
];

export const RULE_OPTIONS = [
  { id: "top10", label: "Top 10", summary: "top 10 commenters", type: "count", count: 10, pct: 100 },
  { id: "top20", label: "Top 20", summary: "top 20 commenters", type: "count", count: 20, pct: 100 },
  { id: "top40", label: "Top 40", summary: "top 40 commenters", type: "count", count: 40, pct: 100 },
  { id: "top100", label: "Top 100", summary: "top 100 commenters", type: "count", count: 100, pct: 100 },
];

export const SPLIT_OPTIONS = [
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

export function titleFromFilename(filename) {
  return String(filename || "")
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
}

export function formatSize(bytes) {
  const mb = Number(bytes || 0) / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return "";
  return mb < 1 ? `${Math.round(mb * 1024)} KB` : `${mb.toFixed(1)} MB`;
}

export async function createServerSession(payload) {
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
