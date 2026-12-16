import { VideoPublicClient } from "@/components/VideoPublicClient.jsx";
import { getVideoById } from "@/lib/db/repositories";
import { videoThreadTarget } from "@/lib/commentProtocol/target";

export async function generateMetadata({ params }) {
  const { id } = await params;
  const canonicalUrl = videoThreadTarget(id).id;
  try {
    const vid = await getVideoById(id);
    if (vid && (vid.is_public || vid.isPublic)) {
      const title = vid.title || "Video";
      const description =
        vid.description || "Watch and join the Comment Protocol discussion on ratemyvideo.xyz";
      return {
        title,
        description,
        alternates: { canonical: canonicalUrl },
        openGraph: {
          title,
          description,
          url: canonicalUrl,
          type: "video.other",
        },
        twitter: {
          card: "summary_large_image",
          title,
          description,
        },
      };
    }
  } catch {
    // fall back to generic metadata
  }
  return {
    title: "Video",
    description: "Watch and comment on ratemyvideo.xyz with Comment Protocol.",
    alternates: { canonical: canonicalUrl },
  };
}

export default async function VideoPublicPage({ params }) {
  const { id } = await params;
  return <VideoPublicClient videoId={id} />;
}
