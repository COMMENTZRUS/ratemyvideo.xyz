import { Inter } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { AppProviders } from "@/components/AppProviders";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#2da6f2",
};

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_RMV_PUBLIC_ORIGIN || "https://ratemyvideo.xyz"),
  alternates: {
    canonical: "./",
  },
  title: {
    default: "ratemyvideo.xyz — Test videos before you publish",
    template: "%s · ratemyvideo.xyz",
  },
  description:
    "Pre-launch video feedback marketplace. Upload a cut, set ETH or Solana USDC commenter bounties, and publish a shareable link with Comment Protocol comments.",
  icons: {
    icon: [{ url: "/favicon.svg?v=2", type: "image/svg+xml" }],
    shortcut: "/favicon.svg?v=2",
  },
  openGraph: {
    title: "ratemyvideo.xyz — Test videos before you publish",
    description:
      "Upload cuts, set ETH or Solana USDC commenter bounties, and share a link with embedded Comment Protocol feedback.",
    type: "website",
  },
};

export default function RootLayout({ children }) {
  const ftdpDeploymentId =
    process.env.NEXT_PUBLIC_FTDP_DEPLOYMENT_ID || "0x8f725bad26d26723edd79f0e202acb6efa34ff545daefdd13e294985ef411623";
  const ftdpSolanaWallet =
    process.env.NEXT_PUBLIC_FTDP_SOLANA_WALLET || "dga7yi2pqYoMghGa21GrikdGiHNXZirx9gKSHfGRFmr";

  return (
    <html lang="en" className={inter.variable}>
      <body>
        <AppProviders>{children}</AppProviders>
        <Script
          src="https://fairtradedata.org/sdk/ftdp-snippet.js"
          strategy="afterInteractive"
        />
        <Script id="ftdp-init" strategy="afterInteractive">{`
          (function initFtdp() {
            var config = {
              endpoint: "https://ftdp-node-production.up.railway.app",
              deploymentId: ${JSON.stringify(ftdpDeploymentId)},
              namespace: "ratemyvideo.xyz",
              consentFlags: "11",
              payoutRail: "solana-usdc",
              contributorSolanaWallet: ${JSON.stringify(ftdpSolanaWallet)},
              autoCapture: { pageViews: true, clicks: true, scrollDepth: true, forms: true, cookies: true, ecommerce: true },
              compliance: {
                plan: "free-community",
                policyVersion: "2026-04",
                jurisdiction: "AUTO",
                defaultListSlug: "default-contacts"
              }
            };
            var initialized = false;
            function boot() {
              if (initialized) return true;
              if (window.FTDP && typeof window.FTDP.init === "function") {
                initialized = true;
                window.FTDP.init(config);
                return true;
              }
              return false;
            }
            if (boot()) return;
            var sdkScript = document.querySelector('script[src="https://fairtradedata.org/sdk/ftdp-snippet.js"]');
            if (sdkScript) {
              sdkScript.addEventListener("load", boot, { once: true });
            }
            var attempts = 0;
            var timer = setInterval(function () {
              attempts += 1;
              if (boot() || attempts >= 50) {
                clearInterval(timer);
              }
            }, 200);
          })();
        `}</Script>
      </body>
    </html>
  );
}
