import { ReviewRequestPublicClient } from "@/components/ReviewRequestPublicClient.jsx";

export const metadata = {
  title: "Review request · ratemyvideo.xyz",
};

export default async function ReviewRequestPage({ params }) {
  const { id } = await params;
  return (
    <main className="container" style={{ padding: "2rem 1rem" }}>
      <ReviewRequestPublicClient requestId={id} />
    </main>
  );
}
