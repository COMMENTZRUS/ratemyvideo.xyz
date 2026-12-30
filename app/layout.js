import { Inter } from "next/font/google";
import "./globals.css";
import { AppProviders } from "@/components/AppProviders";
import { FtdpAnalytics } from "@/components/FtdpAnalytics";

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
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <AppProviders>{children}</AppProviders>
        <FtdpAnalytics namespace="ratemyvideo.xyz" />
      </body>
    </html>
  );
}
