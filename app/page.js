import { LandingPage } from "@/components/LandingPage";

export default function HomePage() {
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  return <LandingPage hasPrivy={hasPrivy} />;
}
