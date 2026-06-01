/** @type {import('next').NextConfig} */
const commentProtocolOrigin =
  process.env.COMMENT_PROTOCOL_API_URL || process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL || "https://commentprotocol.com";

const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    return [
      {
        source: "/api/comment-protocol/:path*",
        destination: `${commentProtocolOrigin.replace(/\/$/, "")}/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
