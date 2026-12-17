import { V2StudioClient } from "@/components/V2StudioClient";

export const metadata = {
  title: "v2 Studio Preview",
  description:
    "Streamlined RateMyVideo experience: drop a video, set an optional USDC reward for top commenters, and publish a shareable link with embedded comments.",
};

export default function V2PreviewPage() {
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  return <V2StudioClient hasPrivy={hasPrivy} />;
}
