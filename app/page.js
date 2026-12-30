import { V2StudioClient } from "@/components/V2StudioClient";
import { isPrivyConfigured } from "@/lib/auth/privy";

export default function HomePage() {
  const hasPrivy = isPrivyConfigured();
  return <V2StudioClient hasPrivy={hasPrivy} />;
}
