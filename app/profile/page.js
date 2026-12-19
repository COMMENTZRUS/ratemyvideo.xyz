import { Suspense } from "react";
import { ProfilePageClient } from "@/components/ProfilePageClient";

export const metadata = {
  title: "Profile & Direct Messages — RateMyVideo",
  description:
    "Manage your RateMyVideo profile, direct messages, and private one-time video invites.",
};

export default function ProfilePage() {
  return (
    <Suspense
      fallback={
        <div className="site">
          <p className="muted">Loading profile…</p>
        </div>
      }
    >
      <ProfilePageClient />
    </Suspense>
  );
}
