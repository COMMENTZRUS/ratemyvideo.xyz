export const SCORE_DIMS = [
  { key: "hook", label: "Hook (opening)" },
  { key: "pacing", label: "Pacing" },
  { key: "clarity", label: "Clarity" },
  { key: "emotion", label: "Emotion" },
  { key: "conversion", label: "Conversion / CTA" },
];

export const DEFAULT_SCORES = { hook: 3, pacing: 3, clarity: 3, emotion: 3, conversion: 3 };

export const TABS = [
  { id: "publish", label: "Publish Video Link" },
  { id: "videos", label: "My Videos" },
  { id: "requests", label: "Requests & A/B" },
  { id: "queue", label: "Review Queue" },
  { id: "thumbnails", label: "Thumbnail Tests" },
  { id: "payouts", label: "Payouts & Profile" },
];

export async function createServerSession(payload) {
  const res = await fetch("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    credentials: "include",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Session creation failed");
  }
}
