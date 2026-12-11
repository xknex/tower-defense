import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Intentionally minimal: the game is fully client-side and needs no
  // special build configuration, except the standalone output used by the
  // Docker deployment (no node_modules in the runtime image).
  output: "standalone",
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            // 'unsafe-inline' on script-src/style-src is required: Next.js
            // streams RSC flight data as inline <script> tags. The app renders
            // no untrusted content, so this does not reintroduce an XSS path.
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline'; " +
              "style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
              "connect-src 'self'; font-src 'self'; object-src 'none'; " +
              "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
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