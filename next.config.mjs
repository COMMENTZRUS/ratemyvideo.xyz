/** @type {import('next').NextConfig} */
const commentProtocolOrigin =
  process.env.COMMENT_PROTOCOL_API_URL ||
  process.env.NEXT_PUBLIC_COMMENT_PROTOCOL_API_URL ||
  "https://www.commentprotocol.com";

const cspHeader = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.commentprotocol.com https://commentprotocol.com https://auth.privy.io https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data: https:",
  "connect-src 'self' https: wss:",
  "frame-src 'self' https://www.commentprotocol.com https://commentprotocol.com https://www.youtube.com https://www.youtube-nocookie.com https://auth.privy.io https://accounts.google.com https://verify.walletconnect.com https://verify.walletconnect.org https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://auth.privy.io https://accounts.google.com",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  turbopack: {
    resolveAlias: {
      "@solana-program/memo": "./lib/solana/memoShim.js",
    },
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.ratemyvideo.xyz" }],
        destination: "https://ratemyvideo.xyz/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "ratemy.video" }],
        destination: "https://ratemyvideo.xyz/:path*",
        permanent: true,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.ratemy.video" }],
        destination: "https://ratemyvideo.xyz/:path*",
        permanent: true,
      },
    ];
  },
  async rewrites() {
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
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Content-Security-Policy",
            value: cspHeader,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
