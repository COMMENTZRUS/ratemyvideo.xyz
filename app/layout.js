import { Inter } from "next/font/google";
import "./globals.css";
import { AppProviders } from "@/components/AppProviders";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_RMV_PUBLIC_ORIGIN || "https://ratemyvideo.xyz"),
  title: {
    default: "RateMyVideo.xyz — Test videos before you publish",
    template: "%s · RateMyVideo.xyz",
  },
  description:
    "Pre-launch video feedback marketplace. Upload a cut, test full edits or opening hooks, run A/B campaigns, and reward top peer reviewers.",
  icons: {
    icon: "/favicon.svg",
  },
  openGraph: {
    title: "RateMyVideo.xyz — Test videos before you publish",
    description:
      "Upload cuts, collect structured peer critiques on hook, pacing, clarity, emotion, and conversion, and settle reviewer bounties.",
    type: "website",
  },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
