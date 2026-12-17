import { V2StudioClient } from "@/components/V2StudioClient";

export default function HomePage() {
  const hasPrivy = Boolean((process.env.NEXT_PUBLIC_PRIVY_APP_ID || "").trim());
  return <V2StudioClient hasPrivy={hasPrivy} />;
}
