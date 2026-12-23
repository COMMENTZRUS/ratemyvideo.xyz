import Link from "next/link";

function safeExternalUrl(raw, fallback) {
  const s = String(raw || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  return fallback;
}

const CP_URL = safeExternalUrl(
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_SITE_URL || process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL,
  "https://www.commentprotocol.com",
).replace(/^https:\/\/commentprotocol\.com(?=\/|$)/i, "https://www.commentprotocol.com");
const PAN_SITE_URL = safeExternalUrl(
  process.env.NEXT_PUBLIC_PANORAMA_SITE_URL || process.env.NEXT_PUBLIC_PANORAMA_ASSET_ORIGIN,
  "https://panoramaprotocol.com",
);

export function ProtocolShowcase({ compact = false }) {
  return (
    <aside className={`protocol-showcase${compact ? " protocol-showcase--compact" : ""}`}>
      <p className="protocol-showcase__label">Powered by</p>
      <div className="protocol-showcase__links">
        <a href={CP_URL} target="_blank" rel="noopener noreferrer">
          Comment Protocol
        </a>
        <span className="protocol-showcase__sep">+</span>
        <a href={PAN_SITE_URL} target="_blank" rel="noopener noreferrer">
          Panorama
        </a>
      </div>
      {!compact ? (
        <p className="protocol-showcase__hint muted">
          Signed review threads and ad-backed creator playback —{" "}
          <Link href="/how-it-works">see how it works</Link>
        </p>
      ) : (
        <Link href="/how-it-works" className="protocol-showcase__demo-link">
          how it works →
        </Link>
      )}
    </aside>
  );
}
