import { DashboardClient } from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Studio Dashboard",
  description: "Upload videos, manage review requests and A/B tests, review clips, and manage Solana bounties.",
};

export default function DashboardPage() {
  return <DashboardClient />;
}
