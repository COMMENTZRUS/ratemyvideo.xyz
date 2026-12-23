"use client";

import { useMemo } from "react";
import { PrivyProvider } from "@privy-io/react-auth";
import {
  defaultSolanaRpcsPlugin,
  toSolanaWalletConnectors,
} from "@privy-io/react-auth/solana";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { SessionProvider } from "@/components/SessionContext";

function resolveAbsoluteSolanaRpc(cluster) {
  const configured = String(process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "").trim();
  const isHttp = /^https?:\/\//i.test(configured);
  if (cluster === "mainnet") {
    if (isHttp && !configured.toLowerCase().includes("devnet") && !configured.toLowerCase().includes("testnet")) {
      return configured;
    }
    return "https://api.mainnet-beta.solana.com";
  }
  if (isHttp && configured.toLowerCase().includes("devnet")) {
    return configured;
  }
  return "https://api.devnet.solana.com";
}

export function AppProviders({ children }) {
  const appId = (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();

  const config = useMemo(() => {
    const solanaConnectors =
      typeof window !== "undefined"
        ? toSolanaWalletConnectors({ shouldAutoConnect: true })
        : undefined;

    return {
      loginMethods: ["email", "google", "twitter", "wallet"],
      appearance: {
        theme: "light",
        accentColor: "#1b6d96",
        walletChainType: "ethereum-and-solana",
      },
      plugins: [defaultSolanaRpcsPlugin()],
      solana: {
        rpcs: {
          "solana:mainnet": {
            rpc: createSolanaRpc(resolveAbsoluteSolanaRpc("mainnet")),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.mainnet-beta.solana.com"),
            blockExplorerUrl: "https://solscan.io",
          },
          "solana:devnet": {
            rpc: createSolanaRpc(resolveAbsoluteSolanaRpc("devnet")),
            rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.devnet.solana.com"),
            blockExplorerUrl: "https://solscan.io?cluster=devnet",
          },
        },
      },
      ...(solanaConnectors
        ? {
            externalWallets: {
              solana: {
                connectors: solanaConnectors,
              },
            },
          }
        : {}),
      embeddedWallets: {
        ethereum: {
          createOnLogin: "users-without-wallets",
        },
        solana: {
          createOnLogin: "users-without-wallets",
        },
      },
    };
  }, []);

  if (!appId) {
    return <SessionProvider>{children}</SessionProvider>;
  }

  return (
    <PrivyProvider appId={appId} config={config}>
      <SessionProvider>{children}</SessionProvider>
    </PrivyProvider>
  );
}
