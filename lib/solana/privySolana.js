import { encodeBase58 } from "@commentzrus/protocol-sdk/browser";

/**
 * Maps a Solana network identifier (`mainnet-beta`, `mainnet`, `devnet`, `testnet`)
 * to the CAIP-2 chain string expected by Privy v3 `@privy-io/react-auth/solana`.
 */
export function resolvePrivySolanaChain(network = "") {
  const explicit = String(
    network || process.env.NEXT_PUBLIC_SOLANA_NETWORK || "",
  )
    .trim()
    .toLowerCase();
  if (explicit === "mainnet" || explicit === "mainnet-beta" || explicit === "solana:mainnet") {
    return "solana:mainnet";
  }
  if (explicit === "testnet" || explicit === "solana:testnet") {
    return "solana:testnet";
  }
  if (explicit === "devnet" || explicit === "solana:devnet") {
    return "solana:devnet";
  }
  const rpc = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").toLowerCase();
  if (rpc.includes("mainnet")) return "solana:mainnet";
  if (rpc.includes("testnet")) return "solana:testnet";
  return "solana:devnet";
}

/**
 * Signs and broadcasts a `@solana/web3.js` `Transaction` (or raw `Uint8Array`)
 * using Privy v3 `useSignAndSendTransaction()` and returns the base58 tx signature.
 */
export async function sendPrivySolanaTransaction({
  signAndSendTransaction,
  transaction,
  wallet,
  network = "",
}) {
  if (typeof signAndSendTransaction !== "function") {
    throw new Error("Privy Solana transaction signer is unavailable.");
  }
  if (!wallet) {
    throw new Error("No connected Privy Solana wallet found.");
  }
  const rawBytes =
    transaction instanceof Uint8Array
      ? transaction
      : new Uint8Array(
          transaction.serialize({
            requireAllSignatures: false,
            verifySignatures: false,
          }),
        );
  const res = await signAndSendTransaction({
    transaction: rawBytes,
    wallet,
    chain: resolvePrivySolanaChain(network),
  });
  const sig = res?.signature;
  if (typeof sig === "string") return sig;
  if (sig instanceof Uint8Array) return encodeBase58(sig);
  return "";
}

/**
 * Signs an arbitrary UTF-8 message with a Privy v3 Solana wallet via
 * `useSignMessage()` from `@privy-io/react-auth/solana` and returns Base58.
 */
export async function signPrivySolanaMessage({ signMessage, message, wallet }) {
  if (typeof signMessage !== "function" || !wallet) {
    throw new Error("Privy Solana message signer is unavailable.");
  }
  const msgBytes =
    message instanceof Uint8Array ? message : new TextEncoder().encode(String(message || ""));
  const res = await signMessage({ message: msgBytes, wallet });
  const sig = res?.signature;
  if (typeof sig === "string") return sig;
  if (sig instanceof Uint8Array) return encodeBase58(sig);
  return "";
}
