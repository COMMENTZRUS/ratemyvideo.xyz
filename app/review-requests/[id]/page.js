import { ReviewRequestPublicClient } from "@/components/ReviewRequestPublicClient.jsx";
import { getReviewRequestById, getVideoById } from "@/lib/db/repositories";

export async function generateMetadata({ params }) {
  const { id } = await params;
  try {
    const req = await getReviewRequestById(id);
    if (req) {
      const vid = await getVideoById(req.video_id || req.videoId);
      if (vid && (vid.is_public || vid.isPublic || req.status === "open")) {
        return {
          title: vid.title || "Review request",
          description: req.goals || "Peer video review request on ratemyvideo.xyz",
        };
      }
    }
  } catch {
    // fall back to generic metadata
  }
  return {
    title: "Review request",
  };
}

export default async function ReviewRequestPage({ params }) {
  const { id } = await params;
  return <ReviewRequestPublicClient requestId={id} />;
}
