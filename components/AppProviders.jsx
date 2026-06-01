"use client";

import { PrivyProvider } from "@privy-io/react-auth";

export function AppProviders({ children }) {
  const appId = (process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim();

  if (!appId) {
    return children;
  }

  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ["email", "google", "twitter", "wallet"],
        appearance: {
          theme: "dark",
          accentColor: "#a78bfa",
        },
        embeddedWallets: {
          createOnLogin: "users-without-wallets",
          solana: {
            createOnLogin: "users-without-wallets",
          },
        },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
